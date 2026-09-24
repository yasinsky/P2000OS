import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { logFailure } from "@/lib/monitoring";
import { normalizeEmailAddress, sha256 } from "./parser";
import { extractEmailDomain } from "./company-match";
import { isTrackingRedirectUrl } from "@/supabase/functions/_shared/link-evidence";
import type { DuplicateCandidate } from "./near-duplicate";
import { EMPTY_LINK_SUMMARY, type TriageLinkSummary } from "./triage-priority";
import type {
  CandidateSource,
  EmailIntakeAnalysis,
  EmailIntakeAnalysisOutput,
  EmailIntakeBodyComment,
  EmailIntakeCandidate,
  EmailIntakeChatMessage,
  EmailIntakeCorrection,
  EmailIntakeDashboard,
  EmailIntakeDetail,
  EmailIntakeFeedbackEvent,
  EmailIntakeFeedbackEventType,
  EmailIntakeIngestionIssue,
  EmailIntakeJob,
  EmailIntakeLinkEvidence,
  EmailIntakeListItem,
  EmailIntakeNoteEntry,
  EmailIntakeRawPreviewStatus,
  EmailIntakeSemanticSegment,
  EmailIntakeSenderLinkRule,
  EmailIntakeStatus,
} from "./types";

type EmailRow = {
  id: string;
  ingestion_id: string;
  subject_raw: string | null;
  original_sender_name: string | null;
  original_sender_email_raw: string | null;
  original_sender_email_normalized: string | null;
  sent_at: string | null;
  received_at: string;
  parsing_status: EmailIntakeStatus;
  overall_confidence: number;
  duplicate_of_email_id: string | null;
  has_attachments: boolean;
  created_at: string;
  body_text: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  matched_company_id: string | null;
  matched_company_name: string | null;
  matched_company_confidence: number | null;
  matched_company_status: "suggested" | "confirmed" | "dismissed" | null;
  matched_company_evidence_id: string | null;
};

type AnnotationRow = {
  email_id: string;
  note_text: string;
  created_at: string;
};

type IngestionRow = {
  id: string;
  user_id: string | null;
  source_type: string;
  inbound_recipient: string;
  forwarding_sender_raw: string;
  source_checksum: string;
  source_bytes: number;
  raw_eml_bucket: string | null;
  raw_eml_path: string | null;
  received_at: string;
  status: string;
  quarantine_reason: string | null;
  failure_code: string | null;
  failure_message_safe: string | null;
};

const EMAIL_SELECT = [
  "id",
  "ingestion_id",
  "subject_raw",
  "original_sender_name",
  "original_sender_email_raw",
  "original_sender_email_normalized",
  "sent_at",
  "received_at",
  "parsing_status",
  "overall_confidence",
  "duplicate_of_email_id",
  "has_attachments",
  "created_at",
  "body_text",
  "archived_at",
  "deleted_at",
  "matched_company_id",
  "matched_company_name",
  "matched_company_confidence",
  "matched_company_status",
  "matched_company_evidence_id",
].join(",");

// Keep this a string literal so Supabase's generated query types can validate
// the projection. The migration-drift test derives its column list from the
// same value and checks every entry against the complete migration history.
export const LINK_EVIDENCE_SELECT = "id,raw_url,resolved_url,category,label,position,content_type,stored_content_path,normalized_text,fetched_at,is_browser_preview,dismissed_at";
export const LINK_EVIDENCE_COLUMNS = Object.freeze(LINK_EVIDENCE_SELECT.split(","));

type LinkEvidenceRow = {
  id: string;
  raw_url: string;
  resolved_url: string | null;
  category: EmailIntakeLinkEvidence["category"];
  label: string | null;
  position: number;
  content_type: string | null;
  stored_content_path: string | null;
  normalized_text: string | null;
  fetched_at: string | null;
  is_browser_preview: boolean;
  dismissed_at: string | null;
};

function mapLinkEvidenceRow(row: LinkEvidenceRow): EmailIntakeLinkEvidence {
  return {
    id: row.id,
    rawUrl: row.raw_url,
    resolvedUrl: row.resolved_url,
    category: row.category,
    label: row.label,
    position: row.position,
    contentType: row.content_type,
    storedContentPath: row.stored_content_path,
    normalizedText: row.normalized_text,
    fetchedAt: row.fetched_at,
    isBrowserPreview: row.is_browser_preview,
    dismissedAt: row.dismissed_at,
  };
}

function requireNoError(error: { message: string } | null, message: string) {
  if (error) throw new Error(message, { cause: error });
}

const SENDER_LINK_RULE_SELECT =
  "id,sender_email_normalized,link_signature,action,category,description,observation_count,applied_count,last_applied_at,created_at";

function mapFeedbackEventRow(row: Record<string, unknown>): EmailIntakeFeedbackEvent {
  return {
    id: String(row.id),
    eventType: row.event_type as EmailIntakeFeedbackEventType,
    emailId: row.email_id == null ? null : String(row.email_id),
    senderEmailNormalized: row.sender_email_normalized == null ? null : String(row.sender_email_normalized),
    senderDomain: row.sender_domain == null ? null : String(row.sender_domain),
    targetRef: row.target_ref == null ? null : String(row.target_ref),
    beforeValue: row.before_value ?? null,
    afterValue: row.after_value ?? null,
    createdAt: String(row.created_at),
  };
}

function mapSenderLinkRuleRow(row: Record<string, unknown>): EmailIntakeSenderLinkRule {
  return {
    id: String(row.id),
    senderEmailNormalized: String(row.sender_email_normalized),
    linkSignature: String(row.link_signature),
    action: row.action as "dismiss" | "classify",
    category: (row.category ?? null) as EmailIntakeLinkEvidence["category"] | null,
    description: String(row.description),
    observationCount: Number(row.observation_count ?? 0),
    appliedCount: Number(row.applied_count ?? 0),
    lastAppliedAt: row.last_applied_at == null ? null : String(row.last_applied_at),
    createdAt: String(row.created_at),
  };
}

function latestNotesByEmail(annotations: AnnotationRow[]) {
  const notes = new Map<string, string>();
  for (const annotation of annotations) {
    if (!notes.has(annotation.email_id)) notes.set(annotation.email_id, annotation.note_text);
  }
  return notes;
}

// Only used as a list-row fallback label when subject parsing failed --
// body_text is already fetched for search matching (see the query filter
// below), so this reuses it rather than adding a query/column.
function bodySnippet(bodyText: string | null) {
  const collapsed = bodyText?.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  return collapsed.length > 80 ? `${collapsed.slice(0, 80)}…` : collapsed;
}

function matchedCompanyFromRow(email: EmailRow): EmailIntakeListItem["matchedCompany"] {
  if (!email.matched_company_id || !email.matched_company_status) return null;
  return {
    companyId: email.matched_company_id,
    companyName: email.matched_company_name ?? "Unknown company",
    confidence: email.matched_company_confidence ?? 0,
    status: email.matched_company_status,
    evidenceId: email.matched_company_evidence_id,
  };
}

export function mapSupabaseEmailListItems(
  emails: EmailRow[],
  annotations: AnnotationRow[],
  filters: {
    query?: string;
    notePresent?: boolean;
    limit?: number;
  } = {},
) {
  const notes = latestNotesByEmail(annotations);
  const sourceByEmail = new Map(emails.map((email) => [email.id, email]));
  const query = filters.query?.trim().toLowerCase();
  return emails
    .map((email): EmailIntakeListItem => {
      const noteText = notes.get(email.id) ?? null;
      let matchedDocumentType: EmailIntakeListItem["matchedDocumentType"] = null;
      if (query) {
        if (noteText?.toLowerCase().includes(query)) matchedDocumentType = "user_note";
        else if (email.subject_raw?.toLowerCase().includes(query)) matchedDocumentType = "subject";
        else matchedDocumentType = "original_email";
      }
      return {
        id: email.id,
        ingestionId: email.ingestion_id,
        subject: email.subject_raw,
        bodySnippet: bodySnippet(email.body_text),
        originalSenderName: email.original_sender_name,
        originalSenderEmail: email.original_sender_email_raw,
        sentAt: email.sent_at,
        receivedAt: email.received_at,
        noteText,
        parsingStatus: email.parsing_status,
        overallConfidence: email.overall_confidence,
        duplicateOfEmailId: email.duplicate_of_email_id,
        hasAttachments: email.has_attachments,
        createdAt: email.created_at,
        matchedDocumentType,
        archivedAt: email.archived_at,
        deletedAt: email.deleted_at,
        matchedCompany: matchedCompanyFromRow(email),
      };
    })
    .filter((email) => {
      if (filters.notePresent && !email.noteText) return false;
      if (!query) return true;
      const source = sourceByEmail.get(email.id);
      return [
        email.subject,
        email.originalSenderName,
        email.originalSenderEmail,
        source?.body_text,
        email.noteText,
      ].some((value) => value?.toLowerCase().includes(query));
    })
    .slice(0, Math.max(1, Math.min(filters.limit ?? 100, 100)));
}

export class SupabaseEmailIntakeRepository {
  constructor(
    private readonly supabase: SupabaseClient,
    readonly userId: string | null,
  ) {}

  get authenticated() {
    return this.userId != null;
  }

  async listEmails(filters: {
    query?: string;
    status?: EmailIntakeStatus;
    minConfidence?: number;
    notePresent?: boolean;
    limit?: number;
    includeArchived?: boolean;
    onlyArchived?: boolean;
  } = {}) {
    if (!this.userId) return [];
    let request = this.supabase.from("ei_emails")
      .select(EMAIL_SELECT)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("received_at", { ascending: false })
      .limit(100);
    if (filters.status) request = request.eq("parsing_status", filters.status);
    if (filters.minConfidence != null) request = request.gte("overall_confidence", filters.minConfidence);
    if (filters.onlyArchived) request = request.not("archived_at", "is", null);
    else if (!filters.includeArchived) request = request.is("archived_at", null);
    const { data, error } = await request;
    requireNoError(error, "Email Intake records could not be loaded.");
    const emails = (data ?? []) as unknown as EmailRow[];
    if (!emails.length) return [];
    const { data: annotationData, error: annotationError } = await this.supabase.from("ei_annotations")
      .select("email_id,note_text,created_at")
      .in("email_id", emails.map((email) => email.id))
      .eq("source", "forwarding_note")
      .order("created_at", { ascending: false });
    requireNoError(annotationError, "Email Intake notes could not be loaded.");
    return mapSupabaseEmailListItems(
      emails,
      (annotationData ?? []) as unknown as AnnotationRow[],
      filters,
    );
  }

  async getDashboard(): Promise<EmailIntakeDashboard> {
    if (!this.userId) return { total: 0, processed: 0, needsReview: 0, duplicates: 0, failed: 0, withNotes: 0, latest: [] };
    const countStatus = (status?: EmailIntakeStatus) => {
      let request = this.supabase.from("ei_emails")
        .select("id", { count: "exact", head: true })
        .eq("user_id", this.userId!)
        .is("deleted_at", null)
        .is("archived_at", null);
      if (status) request = request.eq("parsing_status", status);
      return request;
    };
    const [total, processed, needsReview, duplicates, failed, notes, latest] = await Promise.all([
      countStatus(),
      countStatus("processed"),
      countStatus("needs_review"),
      countStatus("duplicate"),
      countStatus("failed"),
      this.supabase.from("ei_annotations").select("email_id").eq("user_id", this.userId).eq("source", "forwarding_note"),
      this.listEmails({ limit: 12 }),
    ]);
    for (const result of [total, processed, needsReview, duplicates, failed, notes]) {
      requireNoError(result.error, "Email Intake dashboard metrics could not be loaded.");
    }
    const noteEmailIds = new Set(((notes.data ?? []) as Array<{ email_id: string }>).map((row) => row.email_id));
    return {
      total: total.count ?? 0,
      processed: processed.count ?? 0,
      needsReview: needsReview.count ?? 0,
      duplicates: duplicates.count ?? 0,
      failed: failed.count ?? 0,
      withNotes: noteEmailIds.size,
      latest,
    };
  }

  async getEmail(emailId: string): Promise<EmailIntakeDetail | null> {
    if (!this.userId) return null;
    const { data: emailData, error: emailError } = await this.supabase.from("ei_emails")
      .select(EMAIL_SELECT)
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .maybeSingle();
    requireNoError(emailError, "The email could not be loaded.");
    if (!emailData) return null;
    const email = emailData as unknown as EmailRow;
    const [
      ingestionResult,
      annotationsResult,
      participantsResult,
      candidatesResult,
      correctionsResult,
      jobsResult,
      senderPatternsResult,
    ] = await Promise.all([
      this.supabase.from("ei_ingestions")
        .select("id,user_id,source_type,inbound_recipient,forwarding_sender_raw,source_checksum,source_bytes,raw_eml_bucket,raw_eml_path,received_at,status,quarantine_reason,failure_code,failure_message_safe")
        .eq("id", email.ingestion_id)
        .eq("user_id", this.userId)
        .single(),
      this.supabase.from("ei_annotations")
        .select("email_id,note_text,created_at")
        .eq("email_id", emailId)
        .eq("source", "forwarding_note")
        .order("created_at", { ascending: false })
        .limit(1),
      this.supabase.from("ei_participants")
        .select("role,display_name,email_raw,email_normalized,confidence,source,position")
        .eq("email_id", emailId)
        .order("role")
        .order("position"),
      this.supabase.from("ei_field_candidates")
        .select("id,field_name,candidate_value_json,confidence,source,is_selected,created_at")
        .eq("email_id", emailId)
        .order("field_name")
        .order("created_at"),
      this.supabase.from("ei_corrections")
        .select("id,field_name,old_value_json,new_value_json,reason,created_at")
        .eq("email_id", emailId)
        .order("created_at", { ascending: false }),
      this.supabase.from("ei_processing_jobs")
        .select("id,job_type,status,attempts,failure_code,failure_message_safe,created_at,completed_at")
        .eq("email_id", emailId)
        .order("created_at"),
      this.supabase.from("ei_sender_patterns")
        .select("id,sender_email_normalized,pattern_type,instruction,created_at")
        .eq("user_id", this.userId)
        .eq("sender_email_normalized", email.original_sender_email_normalized ?? "__none__")
        .order("created_at", { ascending: false }),
    ]);
    for (const result of [ingestionResult, annotationsResult, participantsResult, candidatesResult, correctionsResult, jobsResult]) {
      requireNoError(result.error, "Email Intake detail metadata could not be loaded.");
    }
    const ingestion = ingestionResult.data as unknown as IngestionRow;
    const annotation = ((annotationsResult.data ?? []) as unknown as AnnotationRow[])[0];
    const candidates = (candidatesResult.data ?? []) as Array<Record<string, unknown>>;
    const corrections = (correctionsResult.data ?? []) as Array<Record<string, unknown>>;
    const jobs = (jobsResult.data ?? []) as Array<Record<string, unknown>>;
    return {
      id: email.id,
      ingestionId: email.ingestion_id,
      subject: email.subject_raw,
      bodySnippet: bodySnippet(email.body_text),
      originalSenderName: email.original_sender_name,
      originalSenderEmail: email.original_sender_email_raw,
      sentAt: email.sent_at,
      receivedAt: email.received_at,
      noteText: annotation?.note_text ?? null,
      parsingStatus: email.parsing_status,
      overallConfidence: email.overall_confidence,
      duplicateOfEmailId: email.duplicate_of_email_id,
      hasAttachments: email.has_attachments,
      createdAt: email.created_at,
      matchedDocumentType: null,
      archivedAt: email.archived_at,
      deletedAt: email.deleted_at,
      matchedCompany: matchedCompanyFromRow(email),
      forwardingSender: ingestion.forwarding_sender_raw,
      inboundRecipient: ingestion.inbound_recipient,
      sourceType: ingestion.source_type,
      sourceChecksum: ingestion.source_checksum,
      sourceBytes: ingestion.source_bytes,
      bodyText: email.body_text,
      participants: ((participantsResult.data ?? []) as Array<Record<string, unknown>>).map((participant) => ({
        displayName: participant.display_name == null ? null : String(participant.display_name),
        emailRaw: String(participant.email_raw),
        emailNormalized: String(participant.email_normalized),
        role: String(participant.role),
        confidence: Number(participant.confidence),
        source: String(participant.source) as CandidateSource,
      })),
      candidates: candidates.map((candidate): EmailIntakeCandidate => ({
        id: String(candidate.id),
        fieldName: String(candidate.field_name),
        value: candidate.candidate_value_json,
        confidence: Number(candidate.confidence),
        source: String(candidate.source) as CandidateSource,
        isSelected: Boolean(candidate.is_selected),
      })),
      corrections: corrections.map((correction): EmailIntakeCorrection => ({
        id: String(correction.id),
        fieldName: String(correction.field_name),
        oldValue: correction.old_value_json,
        newValue: correction.new_value_json,
        reason: correction.reason == null ? null : String(correction.reason),
        createdAt: String(correction.created_at),
      })),
      jobs: jobs.map((job): EmailIntakeJob => ({
        id: String(job.id),
        jobType: String(job.job_type),
        status: String(job.status),
        attempts: Number(job.attempts),
        failureCode: job.failure_code == null ? null : String(job.failure_code),
        failureMessage: job.failure_message_safe == null ? null : String(job.failure_message_safe),
        createdAt: String(job.created_at),
        completedAt: job.completed_at == null ? null : String(job.completed_at),
      })),
      senderPatterns: ((senderPatternsResult.data ?? []) as Array<Record<string, unknown>>)
        .map((row) => ({
          id: String(row.id),
          senderEmailNormalized: String(row.sender_email_normalized),
          patternType: row.pattern_type as "not_company" | "company_override" | "instruction",
          instruction: String(row.instruction),
          createdAt: String(row.created_at),
        })),
      rawPreview: await this.getRawPreviewStatus(email.ingestion_id),
    };
  }

  async getRawSource(emailId: string) {
    if (!this.userId) return null;
    const { data: email, error: emailError } = await this.supabase.from("ei_emails")
      .select("ingestion_id")
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .maybeSingle();
    requireNoError(emailError, "The source owner could not be verified.");
    if (!email) return null;
    const { data: ingestion, error: ingestionError } = await this.supabase.from("ei_ingestions")
      .select("raw_eml_bucket,raw_eml_path,source_checksum")
      .eq("id", email.ingestion_id)
      .eq("user_id", this.userId)
      .maybeSingle();
    requireNoError(ingestionError, "The preserved source could not be located.");
    if (!ingestion?.raw_eml_bucket || !ingestion.raw_eml_path) return null;
    const { data: source, error: storageError } = await this.supabase.storage
      .from(ingestion.raw_eml_bucket)
      .download(ingestion.raw_eml_path);
    requireNoError(storageError, "The preserved source could not be downloaded.");
    if (!source) return null;
    return { bytes: await source.arrayBuffer(), checksum: ingestion.source_checksum };
  }

  async listIngestionIssues(status: "quarantined" | "failed") {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_ingestions")
      .select("id,forwarding_sender_raw,inbound_recipient,received_at,status,quarantine_reason,failure_code,failure_message_safe")
      .eq("user_id", this.userId)
      .eq("status", status)
      .order("received_at", { ascending: false })
      .limit(100);
    requireNoError(error, "Ingestion issues could not be loaded.");
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    if (!rows.length || status === "quarantined") return rows.map((row) => this.mapIngestionIssue(row));
    const { data: normalized, error: normalizedError } = await this.supabase.from("ei_emails")
      .select("ingestion_id")
      .in("ingestion_id", rows.map((row) => String(row.id)));
    requireNoError(normalizedError, "Normalized ingestion links could not be loaded.");
    const normalizedIds = new Set(((normalized ?? []) as Array<{ ingestion_id: string }>).map((row) => row.ingestion_id));
    return rows.filter((row) => !normalizedIds.has(String(row.id))).map((row) => this.mapIngestionIssue(row));
  }

  private mapIngestionIssue(row: Record<string, unknown>): EmailIntakeIngestionIssue {
    return {
      id: String(row.id),
      forwardingSender: String(row.forwarding_sender_raw),
      inboundRecipient: String(row.inbound_recipient),
      receivedAt: String(row.received_at),
      status: String(row.status) as "quarantined" | "failed",
      reason: row.quarantine_reason == null
        ? row.failure_message_safe == null ? null : String(row.failure_message_safe)
        : String(row.quarantine_reason),
      failureCode: row.failure_code == null ? null : String(row.failure_code),
    };
  }

  async applyCorrection(input: {
    emailId: string;
    fieldName: "subject" | "original_sender_email" | "sent_at";
    value: string;
    reason?: string;
  }) {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.rpc("apply_ei_email_correction", {
      target_email_id: input.emailId,
      target_field_name: input.fieldName,
      target_value: input.value,
      target_normalized_value: input.fieldName === "original_sender_email"
        ? normalizeEmailAddress(input.value)
        : input.fieldName === "subject" ? input.value.trim().toLowerCase() : null,
      target_reason: input.reason?.trim() || null,
    });
    requireNoError(error, "The correction could not be saved.");
    return typeof data === "string" ? { emailId: data } : null;
  }

  async listNoteEntries(emailId: string): Promise<EmailIntakeNoteEntry[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_annotations")
      .select("id,note_text,source,created_at")
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .order("created_at", { ascending: true });
    requireNoError(error, "Notes could not be loaded.");
    return ((data ?? []) as Array<{ id: string; note_text: string; source: string; created_at: string }>).map((row) => ({
      id: row.id,
      noteText: row.note_text,
      source: row.source,
      createdAt: row.created_at,
    }));
  }

  async listBodyComments(emailId: string): Promise<EmailIntakeBodyComment[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_email_body_comments")
      .select("id,quoted_text,start_offset,end_offset,comment_text,is_hidden,created_at,updated_at")
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    requireNoError(error, "Comments could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      quotedText: String(row.quoted_text),
      startOffset: row.start_offset == null ? null : Number(row.start_offset),
      endOffset: row.end_offset == null ? null : Number(row.end_offset),
      commentText: String(row.comment_text),
      isHidden: Boolean(row.is_hidden),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  async listEmailLinkEvidence(emailId: string): Promise<EmailIntakeLinkEvidence[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_email_link_evidence")
      .select(LINK_EVIDENCE_SELECT)
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .order("position", { ascending: true });
    requireNoError(error, "Link evidence could not be loaded.");
    return ((data ?? []) as LinkEvidenceRow[]).map(mapLinkEvidenceRow);
  }

  // Includes never-resolved "tracking" rows alongside "unclassified" ones --
  // real-world ESPs (e.g. Salesforce Pardot's /e3t/ click wrapper) route
  // every outbound link, including genuine content CTAs like "Learn more" or
  // "Watch the interview", through the exact same redirect-wrapper host/path
  // shape Sequence 1 uses to detect pure tracking pixels. Shape alone can't
  // tell those apart -- resolution can -- so a "tracking"-shaped row that has
  // never actually been resolved still deserves one resolution attempt.
  // A tracking row whose resolved URL is still the same wrapper also remains
  // eligible. Older resolution runs stopped at HubSpot's HTML redirect page;
  // the current resolver can now follow that page to the real destination.
  async listResolvableLinkEvidence(emailId: string): Promise<EmailIntakeLinkEvidence[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_email_link_evidence")
      .select(LINK_EVIDENCE_SELECT)
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .in("category", ["unclassified", "tracking"])
      .order("position", { ascending: true });
    requireNoError(error, "Link evidence could not be loaded.");
    return ((data ?? []) as LinkEvidenceRow[])
      .map(mapLinkEvidenceRow)
      .filter((link) => !link.resolvedUrl || (link.category === "tracking" && isTrackingRedirectUrl(link.resolvedUrl)));
  }

  async getLinkEvidence(emailId: string, linkId: string): Promise<EmailIntakeLinkEvidence | null> {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_email_link_evidence")
      .select(LINK_EVIDENCE_SELECT)
      .eq("id", linkId)
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .maybeSingle();
    requireNoError(error, "Link evidence could not be loaded.");
    return data ? mapLinkEvidenceRow(data as LinkEvidenceRow) : null;
  }

  async captureLinkContent(
    emailId: string,
    linkId: string,
    input: { bytes: Uint8Array; contentType: string; normalizedText: string; fetchedAt: string },
  ): Promise<{ storedContentPath: string }> {
    if (!this.userId) throw new Error("Unauthorized");
    const storedContentPath = `${this.userId}/${emailId}/${linkId}`;
    const { error: uploadError } = await this.supabase.storage
      .from("email-link-content")
      .upload(storedContentPath, input.bytes, { contentType: input.contentType, upsert: true });
    requireNoError(uploadError, "The captured content could not be stored.");

    const { error: updateError } = await this.supabase.from("ei_email_link_evidence")
      .update({
        content_type: input.contentType,
        stored_content_path: storedContentPath,
        normalized_text: input.normalizedText,
        fetched_at: input.fetchedAt,
      })
      .eq("id", linkId)
      .eq("email_id", emailId)
      .eq("user_id", this.userId);
    requireNoError(updateError, "Captured link content could not be saved.");
    return { storedContentPath };
  }

  async setLinkDismissed(emailId: string, linkId: string, dismissed: boolean): Promise<void> {
    if (!this.userId) return;
    const { error } = await this.supabase.from("ei_email_link_evidence")
      .update({ dismissed_at: dismissed ? new Date().toISOString() : null })
      .eq("id", linkId)
      .eq("email_id", emailId)
      .eq("user_id", this.userId);
    requireNoError(error, "This link's review state could not be saved.");
  }

  async updateResolvedLinkEvidence(
    emailId: string,
    updates: Array<{ id: string; resolvedUrl: string; category: EmailIntakeLinkEvidence["category"] }>,
  ): Promise<void> {
    if (!this.userId || !updates.length) return;
    for (const update of updates) {
      const { error } = await this.supabase.from("ei_email_link_evidence")
        .update({ resolved_url: update.resolvedUrl, category: update.category })
        .eq("id", update.id)
        .eq("email_id", emailId)
        .eq("user_id", this.userId);
      requireNoError(error, "Resolved link evidence could not be saved.");
    }
  }

  async listAnalyses(emailId: string, options: { completedOnly?: boolean } = {}): Promise<EmailIntakeAnalysis[]> {
    if (!this.userId) return [];
    let query = this.supabase.from("ei_email_analyses")
      .select("id,version,status,output,confidence,unresolved_reason,supersedes_id,generated_at")
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .eq("schema_version", "email-ci-schema-v2");
    // Filter before the UI history limit so failed retries cannot hide the
    // latest completed analysis from a later company confirmation.
    if (options.completedOnly) query = query.eq("status", "completed").not("output", "is", null);
    const { data, error } = await query
      .order("version", { ascending: false })
      .limit(5);
    requireNoError(error, "AI summaries could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      version: Number(row.version),
      status: row.status as "completed" | "unresolved",
      output: row.status === "completed" ? (row.output as EmailIntakeAnalysis["output"]) : null,
      confidence: row.confidence == null ? null : Number(row.confidence),
      unresolvedReason: row.unresolved_reason == null ? null : String(row.unresolved_reason),
      supersedesId: row.supersedes_id == null ? null : String(row.supersedes_id),
      generatedAt: String(row.generated_at),
    }));
  }

  async listPriorCompanyAnalyses(input: { emailId: string; senderEmail: string | null; limit: number }) {
    if (!this.userId || !input.senderEmail) return [];
    const normalized = normalizeEmailAddress(input.senderEmail);
    const domain = normalized.split("@")[1];
    if (!domain) return [];
    const genericDomains = new Set(["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "proton.me", "protonmail.com"]);
    let emailsRequest = this.supabase.from("ei_emails")
      .select("id,subject_raw,sent_at")
      .eq("user_id", this.userId)
      .neq("id", input.emailId)
      .order("sent_at", { ascending: false })
      .limit(Math.max(1, Math.min(input.limit * 3, 50)));
    emailsRequest = genericDomains.has(domain)
      ? emailsRequest.eq("original_sender_email_normalized", normalized)
      : emailsRequest.ilike("original_sender_email_normalized", `%@${domain}`);
    const { data: emailRows, error: emailError } = await emailsRequest;
    requireNoError(emailError, "Prior company emails could not be loaded.");
    const emails = (emailRows ?? []) as Array<{ id: string; subject_raw: string | null; sent_at: string | null }>;
    if (!emails.length) return [];
    const { data: analysisRows, error: analysisError } = await this.supabase.from("ei_email_analyses")
      .select("email_id,output,generated_at")
      .eq("user_id", this.userId)
      .eq("status", "completed")
      .eq("schema_version", "email-ci-schema-v2")
      .in("email_id", emails.map((email) => email.id))
      .order("generated_at", { ascending: false });
    requireNoError(analysisError, "Prior company intelligence could not be loaded.");
    const latestByEmail = new Map<string, EmailIntakeAnalysisOutput>();
    for (const row of (analysisRows ?? []) as Array<{ email_id: string; output: EmailIntakeAnalysisOutput }>) {
      if (!latestByEmail.has(row.email_id)) latestByEmail.set(row.email_id, row.output);
    }
    return emails.flatMap((email) => {
      const output = latestByEmail.get(email.id);
      return output ? [{ emailId: email.id, subject: email.subject_raw, sentAt: email.sent_at, output }] : [];
    }).slice(0, Math.max(1, Math.min(input.limit, 20)));
  }

  async persistAnalysisArtifacts(input: {
    emailId: string;
    analysisId: string;
    output: EmailIntakeAnalysisOutput;
    semanticSegments: EmailIntakeSemanticSegment[];
  }) {
    if (!this.userId) return false;
    if (input.output.evidenceObjects.length) {
      const { error } = await this.supabase.from("ei_ci_evidence_objects").insert(
        input.output.evidenceObjects.map((item) => ({
          analysis_id: input.analysisId, email_id: input.emailId, user_id: this.userId,
          evidence_type: item.evidenceType, normalized_title: item.normalizedTitle,
          description: item.description, supporting_quote: item.supportingQuote,
          confidence: item.confidence, semantic_tags: item.semanticTags,
          source_paragraph: item.sourceParagraph, extracted_entities: item.extractedEntities,
          claim_nature: item.claimNature,
        })),
      );
      requireNoError(error, "Competitive evidence objects could not be indexed.");
    }
    const nodesByKey = new Map<string, string>();
    if (input.output.knowledgeGraph.nodes.length) {
      const { data, error } = await this.supabase.from("ei_ci_graph_nodes").insert(
        input.output.knowledgeGraph.nodes.map((node) => ({
          analysis_id: input.analysisId, email_id: input.emailId, user_id: this.userId,
          node_key: node.id, node_type: node.type, label: node.label, confidence: node.confidence,
        })),
      ).select("id,node_key");
      requireNoError(error, "Knowledge graph nodes could not be indexed.");
      for (const row of (data ?? []) as Array<{ id: string; node_key: string }>) nodesByKey.set(row.node_key, row.id);
    }
    const edges = input.output.knowledgeGraph.edges.flatMap((edge) => {
      const sourceNodeId = nodesByKey.get(edge.sourceId); const targetNodeId = nodesByKey.get(edge.targetId);
      return sourceNodeId && targetNodeId ? [{
        analysis_id: input.analysisId, email_id: input.emailId, user_id: this.userId,
        source_node_id: sourceNodeId, target_node_id: targetNodeId,
        relationship: edge.relationship, confidence: edge.confidence, evidence_quote: edge.evidenceQuote,
      }] : [];
    });
    if (edges.length) {
      const { error } = await this.supabase.from("ei_ci_graph_edges").insert(edges);
      requireNoError(error, "Knowledge graph relationships could not be indexed.");
    }
    if (input.semanticSegments.length) {
      const { error } = await this.supabase.from("ei_ci_semantic_segments").insert(
        input.semanticSegments.map((segment) => ({
          analysis_id: input.analysisId, email_id: input.emailId, user_id: this.userId,
          section: segment.section, content: segment.content, content_hash: segment.contentHash,
          embedding: segment.embedding ? `[${segment.embedding.join(",")}]` : null,
          embedding_status: segment.embeddingStatus, embedding_model: segment.embeddingModel,
          unresolved_reason: segment.unresolvedReason,
        })),
      );
      requireNoError(error, "Semantic intelligence segments could not be indexed.");
    }
    return true;
  }

  async listChatMessages(emailId: string): Promise<EmailIntakeChatMessage[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_email_chat_messages")
      .select("id,role,content,suggested_comment_text,suggested_quoted_text,suggested_pattern_type,suggested_pattern_instruction,created_at")
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .order("created_at", { ascending: true })
      .limit(50);
    requireNoError(error, "Chat history could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      role: row.role as "user" | "assistant",
      content: String(row.content),
      suggestedCommentText: row.suggested_comment_text == null ? null : String(row.suggested_comment_text),
      suggestedQuotedText: row.suggested_quoted_text == null ? null : String(row.suggested_quoted_text),
      suggestedPatternType: row.suggested_pattern_type == null ? null : row.suggested_pattern_type as "not_company" | "company_override" | "instruction",
      suggestedPatternInstruction: row.suggested_pattern_instruction == null ? null : String(row.suggested_pattern_instruction),
      createdAt: String(row.created_at),
    }));
  }

  async insertNoteSupplement(emailId: string, noteText: string) {
    if (!this.userId) return null;
    const noteContentHash = await sha256(noteText);
    const { data, error } = await this.supabase.from("ei_annotations").insert({
      email_id: emailId,
      user_id: this.userId,
      note_text: noteText,
      note_content_hash: noteContentHash,
      source: "user_supplement",
    }).select("id,note_text,source,created_at").single();
    requireNoError(error, "The note could not be saved.");
    return data ? { id: data.id as string, noteText: data.note_text as string, source: data.source as string, createdAt: data.created_at as string } : null;
  }

  async insertBodyComment(input: { emailId: string; quotedText: string; startOffset: number | null; endOffset: number | null; commentText: string }) {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_email_body_comments").insert({
      email_id: input.emailId,
      user_id: this.userId,
      quoted_text: input.quotedText,
      start_offset: input.startOffset,
      end_offset: input.endOffset,
      comment_text: input.commentText,
    }).select("id,quoted_text,start_offset,end_offset,comment_text,is_hidden,created_at,updated_at").single();
    requireNoError(error, "The comment could not be saved.");
    if (!data) return null;
    return {
      id: data.id as string,
      quotedText: data.quoted_text as string,
      startOffset: data.start_offset as number | null,
      endOffset: data.end_offset as number | null,
      commentText: data.comment_text as string,
      isHidden: Boolean(data.is_hidden),
      createdAt: data.created_at as string,
      updatedAt: data.updated_at as string,
    };
  }

  async updateBodyComment(emailId: string, commentId: string, changes: { commentText?: string; isHidden?: boolean; deleted?: boolean }) {
    if (!this.userId) return false;
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (changes.commentText !== undefined) patch.comment_text = changes.commentText;
    if (changes.isHidden !== undefined) patch.is_hidden = changes.isHidden;
    if (changes.deleted) patch.deleted_at = new Date().toISOString();
    const { data, error } = await this.supabase.from("ei_email_body_comments")
      .update(patch)
      .eq("id", commentId)
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The comment could not be updated.");
    return Boolean(data);
  }

  async nextAnalysisVersion(emailId: string): Promise<number> {
    if (!this.userId) return 1;
    const { data, error } = await this.supabase.from("ei_email_analyses")
      .select("version")
      .eq("email_id", emailId)
      .eq("user_id", this.userId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    requireNoError(error, "The prior summary version could not be checked.");
    return ((data?.version as number | undefined) ?? 0) + 1;
  }

  async insertAnalysis(input: {
    emailId: string;
    version: number;
    status: "completed" | "unresolved";
    output: Record<string, unknown>;
    confidence: number | null;
    instructionVersion: string;
    schemaVersion: string;
    taskId: string | null;
    feedbackToken: string | null;
    providerId: string | null;
    modelId: string | null;
    policyVersion: string | null;
    unresolvedReason: string | null;
    supersedesId: string | null;
    generatedAt: string;
  }) {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_email_analyses").insert({
      email_id: input.emailId,
      user_id: this.userId,
      version: input.version,
      status: input.status,
      output: input.output,
      confidence: input.confidence,
      instruction_version: input.instructionVersion,
      schema_version: input.schemaVersion,
      task_id: input.taskId,
      feedback_token: input.feedbackToken,
      provider_id: input.providerId,
      model_id: input.modelId,
      policy_version: input.policyVersion,
      unresolved_reason: input.unresolvedReason,
      supersedes_id: input.supersedesId,
      generated_at: input.generatedAt,
    }).select("id").single();
    requireNoError(error, "The summary could not be saved.");
    return data ? (data.id as string) : null;
  }

  async insertChatMessage(input: {
    emailId: string;
    role: "user" | "assistant";
    content: string;
    suggestedCommentText: string | null;
    suggestedQuotedText: string | null;
    aiTaskId: string | null;
    suggestedPatternType?: "not_company" | "company_override" | "instruction" | null;
    suggestedPatternInstruction?: string | null;
  }) {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_email_chat_messages").insert({
      email_id: input.emailId,
      user_id: this.userId,
      role: input.role,
      content: input.content,
      suggested_comment_text: input.suggestedCommentText,
      suggested_quoted_text: input.suggestedQuotedText,
      ai_task_id: input.aiTaskId,
      suggested_pattern_type: input.suggestedPatternType ?? null,
      suggested_pattern_instruction: input.suggestedPatternInstruction ?? null,
    }).select("id,role,content,suggested_comment_text,suggested_quoted_text,suggested_pattern_type,suggested_pattern_instruction,created_at").single();
    requireNoError(error, "The message could not be saved.");
    if (!data) return null;
    return {
      id: data.id as string,
      role: data.role as "user" | "assistant",
      content: data.content as string,
      suggestedCommentText: data.suggested_comment_text as string | null,
      suggestedQuotedText: data.suggested_quoted_text as string | null,
      suggestedPatternType: data.suggested_pattern_type as "not_company" | "company_override" | "instruction" | null,
      suggestedPatternInstruction: data.suggested_pattern_instruction as string | null,
      createdAt: data.created_at as string,
    };
  }

  async getRawPreviewStatus(ingestionId: string): Promise<EmailIntakeRawPreviewStatus> {
    if (!this.userId) return { status: "not_started", failureMessage: null };
    const { data } = await this.supabase.from("ei_raw_email_previews")
      .select("status,failure_message_safe")
      .eq("ingestion_id", ingestionId)
      .eq("user_id", this.userId)
      .maybeSingle();
    if (!data) return { status: "not_started", failureMessage: null };
    return {
      status: data.status as "completed" | "failed",
      failureMessage: data.failure_message_safe ? String(data.failure_message_safe) : null,
    };
  }

  async archiveEmail(emailId: string, archived: boolean) {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_emails")
      .update({ archived_at: archived ? new Date().toISOString() : null })
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The email could not be archived.");
    return Boolean(data);
  }

  async deleteEmail(emailId: string, purgeAfterDays = 30) {
    if (!this.userId) return false;
    const deletedAt = new Date();
    const purgeAfter = new Date(deletedAt.getTime() + purgeAfterDays * 24 * 60 * 60 * 1000);
    const { data, error } = await this.supabase.from("ei_emails")
      .update({ deleted_at: deletedAt.toISOString(), purge_after: purgeAfter.toISOString() })
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The email could not be deleted.");
    return Boolean(data);
  }

  async setCompanyMatch(emailId: string, match: { companyId: string; companyName: string; confidence: number }) {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_emails")
      .update({
        matched_company_id: match.companyId,
        matched_company_name: match.companyName,
        matched_company_confidence: match.confidence,
        matched_company_status: "suggested",
        matched_company_evidence_id: null,
      })
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The company match could not be saved.");
    return Boolean(data);
  }

  async updateConfirmedCompanyEvidence(emailId: string, companyId: string, evidenceId: string) {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_emails")
      .update({ matched_company_evidence_id: evidenceId })
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .eq("matched_company_id", companyId)
      .eq("matched_company_status", "confirmed")
      .select("id")
      .maybeSingle();
    requireNoError(error, "The company evidence link could not be refreshed.");
    return Boolean(data);
  }

  async decideCompanyMatch(emailId: string, decision: "confirmed" | "dismissed" | "suggested", evidenceId: string | null = null) {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_emails")
      .update({ matched_company_status: decision, matched_company_evidence_id: evidenceId })
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .not("matched_company_id", "is", null)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The company match decision could not be saved.");
    return Boolean(data);
  }

  // Triage inputs. Both are keyed by email id so the ranked queue can be built
  // from the rows the list query already returned, without widening the list
  // payload that reaches the browser.
  async listLinkSummariesForEmails(emailIds: string[]): Promise<Map<string, TriageLinkSummary>> {
    const summaries = new Map<string, TriageLinkSummary>();
    if (!this.userId || !emailIds.length) return summaries;
    const { data, error } = await this.supabase.from("ei_email_link_evidence")
      .select("email_id,category,dismissed_at")
      .eq("user_id", this.userId)
      .in("email_id", emailIds.slice(0, 200));
    requireNoError(error, "Link signals for the triage queue could not be loaded.");
    for (const row of (data ?? []) as Array<{ email_id: string; category: EmailIntakeLinkEvidence["category"]; dismissed_at: string | null }>) {
      if (row.dismissed_at) continue;
      const summary = summaries.get(row.email_id) ?? { ...EMPTY_LINK_SUMMARY };
      summary.total += 1;
      if (row.category === "content") summary.content += 1;
      else if (row.category === "social") summary.social += 1;
      else if (row.category === "tracking") summary.tracking += 1;
      else if (row.category === "unsubscribe") summary.unsubscribe += 1;
      summaries.set(row.email_id, summary);
    }
    return summaries;
  }

  async listDuplicateCandidates(emailIds: string[]): Promise<DuplicateCandidate[]> {
    if (!this.userId || !emailIds.length) return [];
    const { data, error } = await this.supabase.from("ei_emails")
      .select("id,subject_raw,original_sender_email_normalized,body_text,received_at,overall_confidence,parsing_status,duplicate_of_email_id")
      .eq("user_id", this.userId)
      .in("id", emailIds.slice(0, 200));
    requireNoError(error, "Duplicate detection inputs could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      subject: row.subject_raw == null ? null : String(row.subject_raw),
      senderEmailNormalized: row.original_sender_email_normalized == null ? null : String(row.original_sender_email_normalized),
      bodyText: row.body_text == null ? null : String(row.body_text),
      receivedAt: String(row.received_at),
      overallConfidence: Number(row.overall_confidence ?? 0),
      parsingStatus: String(row.parsing_status),
      duplicateOfEmailId: row.duplicate_of_email_id == null ? null : String(row.duplicate_of_email_id),
    }));
  }

  async createSenderPattern(input: {
    senderEmailNormalized: string;
    patternType: "not_company" | "company_override" | "instruction";
    instruction: string;
    sourceEmailId?: string | null;
    sourceChatMessageId?: string | null;
  }) {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_sender_patterns").insert({
      user_id: this.userId,
      sender_email_normalized: input.senderEmailNormalized,
      pattern_type: input.patternType,
      instruction: input.instruction,
      source_email_id: input.sourceEmailId ?? null,
      source_chat_message_id: input.sourceChatMessageId ?? null,
    }).select("id,sender_email_normalized,pattern_type,instruction,created_at").single();
    requireNoError(error, "The remembered pattern could not be saved.");
    if (!data) return null;
    return {
      id: data.id as string,
      senderEmailNormalized: data.sender_email_normalized as string,
      patternType: data.pattern_type as "not_company" | "company_override" | "instruction",
      instruction: data.instruction as string,
      createdAt: data.created_at as string,
    };
  }

  async deleteSenderPattern(patternId: string) {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_sender_patterns")
      .delete()
      .eq("id", patternId)
      .eq("user_id", this.userId)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The remembered pattern could not be removed.");
    return Boolean(data);
  }

  async listSenderPatternsForSender(senderEmailNormalized: string) {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_sender_patterns")
      .select("id,sender_email_normalized,pattern_type,instruction,created_at")
      .eq("user_id", this.userId)
      .eq("sender_email_normalized", senderEmailNormalized)
      .order("created_at", { ascending: false });
    requireNoError(error, "Remembered patterns could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      senderEmailNormalized: String(row.sender_email_normalized),
      patternType: row.pattern_type as "not_company" | "company_override" | "instruction",
      instruction: String(row.instruction),
      createdAt: String(row.created_at),
    }));
  }

  // Append-only labelled-example ledger. A failed write must never break the
  // user action that produced it, so this reports and returns instead of
  // throwing -- losing one learning signal is strictly better than losing the
  // correction the user just made.
  async recordFeedbackEvent(input: {
    eventType: EmailIntakeFeedbackEventType;
    emailId?: string | null;
    senderEmailNormalized?: string | null;
    targetRef?: string | null;
    beforeValue?: unknown;
    afterValue?: unknown;
  }): Promise<void> {
    if (!this.userId) return;
    const sender = input.senderEmailNormalized ? normalizeEmailAddress(input.senderEmailNormalized) : null;
    try {
      const { error } = await this.supabase.from("ei_user_feedback_events").insert({
        user_id: this.userId,
        event_type: input.eventType,
        email_id: input.emailId ?? null,
        sender_email_normalized: sender,
        sender_domain: sender ? extractEmailDomain(sender) : null,
        target_ref: input.targetRef ?? null,
        before_value: input.beforeValue ?? null,
        after_value: input.afterValue ?? null,
      });
      if (error) throw new Error(error.message);
    } catch (error) {
      logFailure("db_query", "email_intake.feedback_event_write", error);
    }
  }

  async listFeedbackEventsForSender(senderEmailNormalized: string, limit = 100): Promise<EmailIntakeFeedbackEvent[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_user_feedback_events")
      .select("id,event_type,email_id,sender_email_normalized,sender_domain,target_ref,before_value,after_value,created_at")
      .eq("user_id", this.userId)
      .eq("sender_email_normalized", normalizeEmailAddress(senderEmailNormalized))
      .order("created_at", { ascending: false })
      .limit(Math.max(1, Math.min(limit, 500)));
    requireNoError(error, "Your earlier corrections could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapFeedbackEventRow);
  }

  async listFeedbackEventsForEmail(emailId: string): Promise<EmailIntakeFeedbackEvent[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_user_feedback_events")
      .select("id,event_type,email_id,sender_email_normalized,sender_domain,target_ref,before_value,after_value,created_at")
      .eq("user_id", this.userId)
      .eq("email_id", emailId)
      .order("created_at", { ascending: false });
    requireNoError(error, "Your earlier corrections could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapFeedbackEventRow);
  }

  // Link rows across every email from the same sender -- the raw material for
  // the sender profile (category mix, redirect hosts, dismissed-link rate).
  async listSenderLinkEvidence(senderEmailNormalized: string, emailLimit = 25): Promise<EmailIntakeLinkEvidence[]> {
    if (!this.userId) return [];
    const { data: emailRows, error: emailError } = await this.supabase.from("ei_emails")
      .select("id")
      .eq("user_id", this.userId)
      .eq("original_sender_email_normalized", normalizeEmailAddress(senderEmailNormalized))
      .is("deleted_at", null)
      .order("received_at", { ascending: false })
      .limit(Math.max(1, Math.min(emailLimit, 100)));
    requireNoError(emailError, "Earlier emails from this sender could not be loaded.");
    const emailIds = ((emailRows ?? []) as Array<{ id: string }>).map((row) => row.id);
    if (!emailIds.length) return [];
    const { data, error } = await this.supabase.from("ei_email_link_evidence")
      .select(LINK_EVIDENCE_SELECT)
      .eq("user_id", this.userId)
      .in("email_id", emailIds);
    requireNoError(error, "Link evidence for this sender could not be loaded.");
    return ((data ?? []) as LinkEvidenceRow[]).map(mapLinkEvidenceRow);
  }

  async listSenderLinkRules(senderEmailNormalized: string): Promise<EmailIntakeSenderLinkRule[]> {
    if (!this.userId) return [];
    const { data, error } = await this.supabase.from("ei_sender_link_rules")
      .select(SENDER_LINK_RULE_SELECT)
      .eq("user_id", this.userId)
      .eq("sender_email_normalized", normalizeEmailAddress(senderEmailNormalized))
      .order("created_at", { ascending: false });
    requireNoError(error, "Your remembered link rules could not be loaded.");
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapSenderLinkRuleRow);
  }

  async createSenderLinkRule(input: {
    senderEmailNormalized: string;
    linkSignature: string;
    action: "dismiss" | "classify";
    category?: EmailIntakeLinkEvidence["category"] | null;
    description: string;
    observationCount: number;
    sourceEmailId?: string | null;
  }): Promise<EmailIntakeSenderLinkRule | null> {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_sender_link_rules")
      .upsert({
        user_id: this.userId,
        sender_email_normalized: normalizeEmailAddress(input.senderEmailNormalized),
        link_signature: input.linkSignature,
        action: input.action,
        category: input.category ?? null,
        description: input.description,
        observation_count: input.observationCount,
        source_email_id: input.sourceEmailId ?? null,
      }, { onConflict: "user_id,sender_email_normalized,link_signature,action" })
      .select(SENDER_LINK_RULE_SELECT)
      .single();
    requireNoError(error, "The link rule could not be saved.");
    return data ? mapSenderLinkRuleRow(data as Record<string, unknown>) : null;
  }

  async deleteSenderLinkRule(ruleId: string): Promise<boolean> {
    if (!this.userId) return false;
    const { data, error } = await this.supabase.from("ei_sender_link_rules")
      .delete()
      .eq("id", ruleId)
      .eq("user_id", this.userId)
      .select("id")
      .maybeSingle();
    requireNoError(error, "The link rule could not be removed.");
    return Boolean(data);
  }

  // Makes "this rule saved you 4 fetches" answerable in the rules list.
  async recordSenderLinkRuleApplications(counts: Map<string, number>): Promise<void> {
    if (!this.userId || !counts.size) return;
    const appliedAt = new Date().toISOString();
    for (const [ruleId, applications] of counts) {
      const { data, error } = await this.supabase.from("ei_sender_link_rules")
        .select("applied_count")
        .eq("id", ruleId)
        .eq("user_id", this.userId)
        .maybeSingle();
      if (error || !data) continue;
      await this.supabase.from("ei_sender_link_rules")
        .update({
          applied_count: Number((data as { applied_count: number }).applied_count) + applications,
          last_applied_at: appliedAt,
        })
        .eq("id", ruleId)
        .eq("user_id", this.userId);
    }
  }

  async getShellStatus() {
    if (!this.userId) return { connected: false, emails: 0, unresolved: 0 };
    try {
      const [emails, quarantined] = await Promise.all([
        this.supabase.from("ei_emails").select("parsing_status").eq("user_id", this.userId),
        this.supabase.from("ei_ingestions")
          .select("id", { count: "exact", head: true })
          .eq("user_id", this.userId)
          .eq("status", "quarantined"),
      ]);
      requireNoError(emails.error, "Email status could not be loaded.");
      requireNoError(quarantined.error, "Quarantine status could not be loaded.");
      const statuses = (emails.data ?? []) as Array<{ parsing_status: EmailIntakeStatus }>;
      return {
        connected: true,
        emails: statuses.length,
        unresolved: statuses.filter((row) => ["needs_review", "failed"].includes(row.parsing_status)).length
          + (quarantined.count ?? 0),
      };
    } catch {
      return { connected: false, emails: 0, unresolved: 0 };
    }
  }
}

export async function getSupabaseEmailIntakeRepository() {
  const supabase = await createSupabaseServerClient();
  try {
    const { data: { user } } = await supabase.auth.getUser();
    return new SupabaseEmailIntakeRepository(supabase, user?.id ?? null);
  } catch (error) {
    // Never let a session-lookup failure (bad/rotated key, network error) throw
    // out of every page that reads Email Intake status; treat as signed out.
    logFailure("auth", "email_intake.supabase_user_lookup", error);
    return new SupabaseEmailIntakeRepository(supabase, null);
  }
}
