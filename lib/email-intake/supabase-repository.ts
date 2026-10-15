import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseSession } from "@/lib/supabase/server";
import type { EmailIntakeListItem, EmailIntakeStatus } from "./types";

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

function requireNoError(error: { message: string } | null, message: string) {
  if (error) throw new Error(message, { cause: error });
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

  async getEmail(emailId: string): Promise<EmailIntakeListItem | null> {
    if (!this.userId) return null;
    const { data, error } = await this.supabase.from("ei_emails")
      .select(EMAIL_SELECT)
      .eq("id", emailId)
      .eq("user_id", this.userId)
      .maybeSingle();
    requireNoError(error, "The email could not be loaded.");
    if (!data) return null;
    return mapSupabaseEmailListItems([data as unknown as EmailRow], [])[0];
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
  const { supabase, user } = await getSupabaseSession();
  // Without a session the repository answers from no client: every read is gated on userId.
  return new SupabaseEmailIntakeRepository((supabase ?? null) as SupabaseClient, user?.id ?? null);
}
