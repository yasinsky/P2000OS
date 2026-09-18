import { env } from "cloudflare:workers";
import { normalizeEmailAddress } from "./parser";
import type {
  CandidateSource,
  EmailIntakeCandidate,
  EmailIntakeCorrection,
  EmailIntakeDashboard,
  EmailIntakeDetail,
  EmailIntakeJob,
  EmailIntakeListItem,
  EmailIntakeStatus,
  EmailParticipant,
  ParsedForwardedEmail,
} from "./types";

type Row = Record<string, unknown>;

export const EMAIL_INTAKE_WORKSPACE_USER_ID = "pmm-os-private-workspace";

function text(value: unknown) {
  return value == null ? null : String(value);
}

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function bodySnippet(value: unknown) {
  const collapsed = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!collapsed) return null;
  return collapsed.length > 80 ? `${collapsed.slice(0, 80)}…` : collapsed;
}

function mapListItem(row: Row): EmailIntakeListItem {
  return {
    id: String(row.id),
    ingestionId: String(row.ingestionId),
    subject: text(row.subject),
    bodySnippet: bodySnippet(row.bodyText),
    originalSenderName: text(row.originalSenderName),
    originalSenderEmail: text(row.originalSenderEmail),
    sentAt: text(row.sentAt),
    receivedAt: String(row.receivedAt),
    noteText: text(row.noteText),
    parsingStatus: String(row.parsingStatus) as EmailIntakeStatus,
    overallConfidence: number(row.overallConfidence),
    duplicateOfEmailId: text(row.duplicateOfEmailId),
    hasAttachments: Boolean(row.hasAttachments),
    createdAt: String(row.createdAt),
    matchedDocumentType: text(row.matchedDocumentType) as EmailIntakeListItem["matchedDocumentType"],
    archivedAt: null,
    deletedAt: null,
    matchedCompany: null,
  };
}

const listSelect = `
  SELECT e.id, e.ingestion_id AS ingestionId, e.subject_raw AS subject,
    e.original_sender_name AS originalSenderName,
    e.original_sender_email_raw AS originalSenderEmail,
    e.sent_at AS sentAt, e.received_at AS receivedAt,
    (SELECT a.note_text FROM ei_annotations a WHERE a.email_id = e.id ORDER BY a.created_at DESC LIMIT 1) AS noteText,
    e.parsing_status AS parsingStatus, e.overall_confidence AS overallConfidence,
    e.duplicate_of_email_id AS duplicateOfEmailId, e.has_attachments AS hasAttachments,
    e.created_at AS createdAt
  FROM ei_emails e
`;

export class EmailIntakeRepository {
  private get db() {
    if (!env.DB) throw new Error("Email Intake database binding is unavailable.");
    return env.DB;
  }

  async listEmails(filters: {
    query?: string;
    status?: EmailIntakeStatus;
    minConfidence?: number;
    notePresent?: boolean;
    limit?: number;
  } = {}) {
    const conditions = ["e.user_id = ?"];
    const bindings: unknown[] = [EMAIL_INTAKE_WORKSPACE_USER_ID];
    const query = filters.query?.trim();
    if (query) {
      conditions.push(`(
        e.subject_raw LIKE ? COLLATE NOCASE OR
        e.original_sender_name LIKE ? COLLATE NOCASE OR
        e.original_sender_email_raw LIKE ? COLLATE NOCASE OR
        e.body_text LIKE ? COLLATE NOCASE OR
        EXISTS (SELECT 1 FROM ei_annotations a WHERE a.email_id = e.id AND a.note_text LIKE ? COLLATE NOCASE)
      )`);
      const search = `%${query}%`;
      bindings.push(search, search, search, search, search);
    }
    if (filters.status) {
      conditions.push("e.parsing_status = ?");
      bindings.push(filters.status);
    }
    if (filters.minConfidence != null) {
      conditions.push("e.overall_confidence >= ?");
      bindings.push(filters.minConfidence);
    }
    if (filters.notePresent) {
      conditions.push("EXISTS (SELECT 1 FROM ei_annotations a WHERE a.email_id = e.id)");
    }
    const limit = Math.max(1, Math.min(filters.limit ?? 100, 250));
    bindings.push(limit);
    const result = await this.db.prepare(`
      ${listSelect}
      WHERE ${conditions.join(" AND ")}
      ORDER BY e.received_at DESC
      LIMIT ?
    `).bind(...bindings).all<Row>();
    return result.results.map((row) => {
      const item = mapListItem(row);
      if (!query) return item;
      const lowered = query.toLowerCase();
      return {
        ...item,
        matchedDocumentType: item.noteText?.toLowerCase().includes(lowered)
          ? "user_note" as const
          : item.subject?.toLowerCase().includes(lowered)
            ? "subject" as const
            : "original_email" as const,
      };
    });
  }

  async getDashboard(): Promise<EmailIntakeDashboard> {
    const row = await this.db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN parsing_status = 'processed' THEN 1 ELSE 0 END) AS processed,
        SUM(CASE WHEN parsing_status = 'needs_review' THEN 1 ELSE 0 END) AS needsReview,
        SUM(CASE WHEN parsing_status = 'duplicate' THEN 1 ELSE 0 END) AS duplicates,
        SUM(CASE WHEN parsing_status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM ei_annotations a WHERE a.email_id = e.id) THEN 1 ELSE 0 END) AS withNotes
      FROM ei_emails e WHERE user_id = ?
    `).bind(EMAIL_INTAKE_WORKSPACE_USER_ID).first<Row>();
    return {
      total: number(row?.total),
      processed: number(row?.processed),
      needsReview: number(row?.needsReview),
      duplicates: number(row?.duplicates),
      failed: number(row?.failed),
      withNotes: number(row?.withNotes),
      latest: await this.listEmails({ limit: 12 }),
    };
  }

  async getEmail(emailId: string): Promise<EmailIntakeDetail | null> {
    const row = await this.db.prepare(`
      SELECT e.id, e.ingestion_id AS ingestionId, e.subject_raw AS subject,
        e.original_sender_name AS originalSenderName,
        e.original_sender_email_raw AS originalSenderEmail,
        e.sent_at AS sentAt, e.received_at AS receivedAt,
        (SELECT a.note_text FROM ei_annotations a WHERE a.email_id = e.id ORDER BY a.created_at DESC LIMIT 1) AS noteText,
        e.parsing_status AS parsingStatus, e.overall_confidence AS overallConfidence,
        e.duplicate_of_email_id AS duplicateOfEmailId, e.has_attachments AS hasAttachments,
        e.created_at AS createdAt, e.body_text AS bodyText,
        i.forwarding_sender_raw AS forwardingSender, i.inbound_recipient AS inboundRecipient,
        i.source_type AS sourceType, i.source_checksum AS sourceChecksum, i.source_bytes AS sourceBytes
      FROM ei_emails e
      JOIN ei_ingestions i ON i.id = e.ingestion_id
      WHERE e.id = ? AND e.user_id = ?
    `).bind(emailId, EMAIL_INTAKE_WORKSPACE_USER_ID).first<Row>();
    if (!row) return null;
    const [participants, candidates, corrections, jobs] = await Promise.all([
      this.db.prepare(`SELECT role, display_name AS displayName, email_raw AS emailRaw,
        email_normalized AS emailNormalized, confidence, source
        FROM ei_participants WHERE email_id = ? ORDER BY role, position`).bind(emailId).all<Row>(),
      this.db.prepare(`SELECT id, field_name AS fieldName, candidate_value_json AS valueJson,
        confidence, source, is_selected AS isSelected
        FROM ei_field_candidates WHERE email_id = ? ORDER BY field_name, created_at`).bind(emailId).all<Row>(),
      this.db.prepare(`SELECT id, field_name AS fieldName, old_value_json AS oldValueJson,
        new_value_json AS newValueJson, reason, created_at AS createdAt
        FROM ei_corrections WHERE email_id = ? ORDER BY created_at DESC`).bind(emailId).all<Row>(),
      this.db.prepare(`SELECT id, job_type AS jobType, status, attempts,
        failure_code AS failureCode, failure_message_safe AS failureMessage,
        created_at AS createdAt, completed_at AS completedAt
        FROM ei_processing_jobs WHERE email_id = ? ORDER BY created_at`).bind(emailId).all<Row>(),
    ]);
    return {
      ...mapListItem(row),
      forwardingSender: String(row.forwardingSender),
      inboundRecipient: String(row.inboundRecipient),
      sourceType: String(row.sourceType),
      sourceChecksum: String(row.sourceChecksum),
      sourceBytes: number(row.sourceBytes),
      bodyText: text(row.bodyText),
      participants: participants.results.map((item) => ({
        displayName: text(item.displayName),
        emailRaw: String(item.emailRaw),
        emailNormalized: String(item.emailNormalized),
        role: String(item.role),
        confidence: number(item.confidence),
        source: String(item.source) as CandidateSource,
      })),
      candidates: candidates.results.map((item): EmailIntakeCandidate => ({
        id: String(item.id),
        fieldName: String(item.fieldName),
        value: json(item.valueJson, null),
        confidence: number(item.confidence),
        source: String(item.source) as CandidateSource,
        isSelected: Boolean(item.isSelected),
      })),
      corrections: corrections.results.map((item): EmailIntakeCorrection => ({
        id: String(item.id),
        fieldName: String(item.fieldName),
        oldValue: json(item.oldValueJson, null),
        newValue: json(item.newValueJson, null),
        reason: text(item.reason),
        createdAt: String(item.createdAt),
      })),
      jobs: jobs.results.map((item): EmailIntakeJob => ({
        id: String(item.id),
        jobType: String(item.jobType),
        status: String(item.status),
        attempts: number(item.attempts),
        failureCode: text(item.failureCode),
        failureMessage: text(item.failureMessage),
        createdAt: String(item.createdAt),
        completedAt: text(item.completedAt),
      })),
      senderPatterns: [],
      rawPreview: { status: "not_started", failureMessage: null },
    };
  }

  async getRawSource(emailId: string) {
    return this.db.prepare(`
      SELECT i.raw_source_text AS rawSource, i.source_checksum AS checksum
      FROM ei_emails e JOIN ei_ingestions i ON i.id = e.ingestion_id
      WHERE e.id = ? AND e.user_id = ?
    `).bind(emailId, EMAIL_INTAKE_WORKSPACE_USER_ID).first<{ rawSource: string; checksum: string }>();
  }

  async findPreservedByChecksum(checksum: string) {
    return this.db.prepare(`
      SELECT i.id AS ingestionId, e.id AS emailId
      FROM ei_ingestions i LEFT JOIN ei_emails e ON e.ingestion_id = i.id
      WHERE i.user_id = ? AND i.source_checksum = ?
    `).bind(EMAIL_INTAKE_WORKSPACE_USER_ID, checksum).first<{ ingestionId: string; emailId: string | null }>();
  }

  async preserveIngestion(input: {
    id: string;
    checksum: string;
    sourceBytes: number;
    rawSource: string;
    forwardingSenderRaw: string;
    forwardingSenderNormalized: string;
    inboundRecipient: string;
    receivedAt: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ei_ingestions (
        id, user_id, source_type, source_checksum, source_bytes, raw_source_text,
        forwarding_sender_raw, forwarding_sender_normalized, inbound_recipient,
        received_at, status, processing_attempts, last_processing_at, created_at, updated_at
      ) VALUES (?, ?, 'manual_forward', ?, ?, ?, ?, ?, ?, ?, 'preserved', 0, NULL, ?, ?)
    `).bind(
      input.id,
      EMAIL_INTAKE_WORKSPACE_USER_ID,
      input.checksum,
      input.sourceBytes,
      input.rawSource,
      input.forwardingSenderRaw,
      input.forwardingSenderNormalized,
      input.inboundRecipient,
      input.receivedAt,
      input.receivedAt,
      input.receivedAt,
    ).run();
  }

  async findEmailByFingerprint(fingerprint: string) {
    return this.db.prepare(`SELECT id FROM ei_emails WHERE user_id = ? AND deduplication_fingerprint = ? ORDER BY created_at LIMIT 1`)
      .bind(EMAIL_INTAKE_WORKSPACE_USER_ID, fingerprint)
      .first<{ id: string }>();
  }

  async persistParsed(input: {
    emailId: string;
    ingestionId: string;
    receivedAt: string;
    parsed: ParsedForwardedEmail;
    bodyHash: string;
    noteHash: string | null;
    fingerprint: string;
    duplicateOfEmailId: string | null;
  }) {
    const status: EmailIntakeStatus = input.duplicateOfEmailId
      ? "duplicate"
      : input.parsed.overallConfidence >= 0.7 && input.parsed.original.sender.value && input.parsed.original.bodyText.value
        ? "processed"
        : "needs_review";
    const now = new Date().toISOString();
    const sender = input.parsed.original.sender.value;
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`INSERT INTO ei_emails (
        id, user_id, ingestion_id, original_message_id, subject_raw, subject_normalized,
        sent_at, received_at, original_sender_name, original_sender_email_raw,
        original_sender_email_normalized, body_text, body_content_hash,
        deduplication_fingerprint, parsing_status, overall_confidence,
        duplicate_of_email_id, has_attachments, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
        .bind(
          input.emailId,
          EMAIL_INTAKE_WORKSPACE_USER_ID,
          input.ingestionId,
          input.parsed.original.messageId.value,
          input.parsed.original.subject.value,
          input.parsed.original.subject.value?.trim().toLowerCase() ?? null,
          input.parsed.original.sentAt.value,
          input.receivedAt,
          sender?.displayName ?? null,
          sender?.emailRaw ?? null,
          sender?.emailNormalized ?? null,
          input.parsed.original.bodyText.value,
          input.bodyHash,
          input.fingerprint,
          status,
          input.parsed.overallConfidence,
          input.duplicateOfEmailId,
          now,
          now,
        ),
    ];

    const participantGroups: Array<[string, EmailParticipant[], number]> = [
      ["from", sender ? [sender] : [], input.parsed.original.sender.confidence],
      ["to", input.parsed.original.recipients.value ?? [], input.parsed.original.recipients.confidence],
      ["cc", input.parsed.original.cc.value ?? [], input.parsed.original.cc.confidence],
    ];
    for (const [role, participants, confidence] of participantGroups) {
      participants.forEach((participant, index) => {
        statements.push(this.db.prepare(`INSERT INTO ei_participants (
          id, email_id, user_id, role, display_name, email_raw, email_normalized,
          position, confidence, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'forwarded_header', ?)`)
          .bind(
            crypto.randomUUID(), input.emailId, EMAIL_INTAKE_WORKSPACE_USER_ID,
            role, participant.displayName, participant.emailRaw, participant.emailNormalized,
            index, confidence, now,
          ));
      });
    }
    if (input.parsed.note.text) {
      statements.push(this.db.prepare(`INSERT INTO ei_annotations (
        id, email_id, user_id, note_text, note_content_hash, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'forwarding_note', ?, ?)`)
        .bind(
          crypto.randomUUID(), input.emailId, EMAIL_INTAKE_WORKSPACE_USER_ID,
          input.parsed.note.text, input.noteHash, now, now,
        ));
    }

    const candidates = [
      ["original_sender", input.parsed.original.sender],
      ["original_recipients", input.parsed.original.recipients],
      ["original_cc", input.parsed.original.cc],
      ["original_subject", input.parsed.original.subject],
      ["original_sent_at", input.parsed.original.sentAt],
      ["original_body", input.parsed.original.bodyText],
    ] as const;
    for (const [fieldName, item] of candidates) {
      statements.push(this.db.prepare(`INSERT INTO ei_field_candidates (
        id, email_id, field_name, candidate_value_json, confidence, source, is_selected, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(
          crypto.randomUUID(), input.emailId, fieldName, JSON.stringify(item.value),
          item.confidence, item.source, item.value == null ? 0 : 1, now,
        ));
    }

    for (const jobType of ["parse_email", "deduplicate", "create_search_documents"]) {
      statements.push(this.db.prepare(`INSERT INTO ei_processing_jobs (
        id, user_id, email_id, ingestion_id, job_type, status, attempts, max_attempts,
        available_at, started_at, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'completed', 1, 3, ?, ?, ?, ?, ?)`)
        .bind(
          crypto.randomUUID(), EMAIL_INTAKE_WORKSPACE_USER_ID, input.emailId,
          input.ingestionId, jobType, now, now, now, now, now,
        ));
    }
    statements.push(this.db.prepare(`UPDATE ei_ingestions SET status = ?, processing_attempts = 1,
      last_processing_at = ?, updated_at = ? WHERE id = ?`)
      .bind(status, now, now, input.ingestionId));
    await this.db.batch(statements);
    return { status, emailId: input.emailId };
  }

  async markIngestionFailed(ingestionId: string, code: string, safeMessage: string) {
    const now = new Date().toISOString();
    await this.db.prepare(`UPDATE ei_ingestions SET status = 'failed', failure_code = ?,
      failure_message_safe = ?, processing_attempts = processing_attempts + 1,
      last_processing_at = ?, updated_at = ? WHERE id = ?`)
      .bind(code, safeMessage, now, now, ingestionId).run();
  }

  async applyCorrection(input: {
    emailId: string;
    fieldName: "subject" | "original_sender_email" | "sent_at";
    value: string;
    reason?: string;
  }) {
    const column = {
      subject: "subject_raw",
      original_sender_email: "original_sender_email_raw",
      sent_at: "sent_at",
    }[input.fieldName];
    const current = await this.db.prepare(`SELECT ${column} AS value FROM ei_emails WHERE id = ? AND user_id = ?`)
      .bind(input.emailId, EMAIL_INTAKE_WORKSPACE_USER_ID).first<{ value: string | null }>();
    if (!current) return null;
    const now = new Date().toISOString();
    const statements = [
      this.db.prepare(`UPDATE ei_emails SET ${column} = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
        .bind(input.value, now, input.emailId, EMAIL_INTAKE_WORKSPACE_USER_ID),
      this.db.prepare(`UPDATE ei_field_candidates SET is_selected = 0 WHERE email_id = ? AND field_name IN (?, ?)`)
        .bind(input.emailId, input.fieldName, input.fieldName === "subject" ? "original_subject" : input.fieldName === "sent_at" ? "original_sent_at" : "original_sender"),
      this.db.prepare(`INSERT INTO ei_corrections (
        id, email_id, user_id, field_name, old_value_json, new_value_json, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(
          crypto.randomUUID(), input.emailId, EMAIL_INTAKE_WORKSPACE_USER_ID,
          input.fieldName, JSON.stringify(current.value), JSON.stringify(input.value),
          input.reason?.trim() || null, now,
        ),
      this.db.prepare(`INSERT INTO ei_field_candidates (
        id, email_id, field_name, candidate_value_json, confidence, source, is_selected, created_at
      ) VALUES (?, ?, ?, ?, 1, 'manual', 1, ?)`)
        .bind(crypto.randomUUID(), input.emailId, input.fieldName, JSON.stringify(input.value), now),
    ];
    if (input.fieldName === "subject") {
      statements.push(this.db.prepare(`UPDATE ei_emails SET subject_normalized = ? WHERE id = ?`)
        .bind(input.value.trim().toLowerCase(), input.emailId));
    }
    if (input.fieldName === "original_sender_email") {
      statements.push(this.db.prepare(`UPDATE ei_emails SET original_sender_email_normalized = ? WHERE id = ?`)
        .bind(normalizeEmailAddress(input.value), input.emailId));
    }
    await this.db.batch(statements);
    return { emailId: input.emailId };
  }

  async getShellStatus() {
    try {
      const row = await this.db.prepare(`SELECT COUNT(*) AS emails,
        SUM(CASE WHEN parsing_status IN ('needs_review','failed','quarantined') THEN 1 ELSE 0 END) AS unresolved
        FROM ei_emails WHERE user_id = ?`)
        .bind(EMAIL_INTAKE_WORKSPACE_USER_ID).first<Row>();
      return { connected: true, emails: number(row?.emails), unresolved: number(row?.unresolved) };
    } catch {
      return { connected: false, emails: 0, unresolved: 0 };
    }
  }
}

let repository: EmailIntakeRepository | undefined;

export function getEmailIntakeRepository() {
  repository ??= new EmailIntakeRepository();
  return repository;
}
