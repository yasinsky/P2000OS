import { createClient } from "@supabase/supabase-js";
import PostalMime from "postal-mime";
import {
  createDeduplicationFingerprint,
  parseForwardedEmail,
  sha256,
} from "../_shared/forwarded-parser.ts";
import {
  MimeProcessingError,
  parseMimeMessage,
  sha256Bytes,
} from "../_shared/mime-parser.ts";
import {
  parserCandidateRows,
  preserveCorrectedColumns,
  protectedParserFields,
} from "../_shared/processor-logic.ts";
import { computeEmailPreviewSourceChecksum } from "../_shared/email-preview.ts";
import { maybeSendFirstUploadConfirmation, maybeSendHalfNeedsReviewNudge } from "../_shared/lifecycle-emails.ts";
import { classifyEmailLink, extractLinksFromHtml, isBrowserPreviewLabel } from "../_shared/link-evidence.ts";

type SupabaseClient = ReturnType<typeof createClient>;

type ClaimedJob = {
  id: string;
  user_id: string | null;
  email_id: string | null;
  ingestion_id: string;
  job_type: string;
  status: string;
  attempts: number;
  max_attempts: number;
};

type Ingestion = {
  id: string;
  user_id: string | null;
  forwarding_sender_raw: string;
  forwarding_sender_normalized: string;
  source_checksum: string;
  raw_eml_bucket: string | null;
  raw_eml_path: string | null;
  received_at: string;
};

type ExistingEmail = {
  id: string;
  subject_raw: string | null;
  sent_at: string | null;
  original_sender_name: string | null;
  original_sender_email_raw: string | null;
  original_sender_email_normalized: string | null;
};

type PersistedEmailSource = {
  id: string;
  subject_raw: string | null;
  sent_at: string | null;
  original_sender_name: string | null;
  original_sender_email_raw: string | null;
  body_text: string | null;
};

type FailureCode =
  | "INGESTION_LOAD_FAILED"
  | "RAW_EMAIL_DOWNLOAD_FAILED"
  | "RAW_EMAIL_CHECKSUM_MISMATCH"
  | "MIME_PARSE_FAILED"
  | "ATTACHMENT_LIMIT_EXCEEDED"
  | "UNSUPPORTED_ENCODING"
  | "STORAGE_UPLOAD_FAILED"
  | "PERSISTENCE_FAILED";

class ProcessorFailure extends Error {
  constructor(
    readonly code: FailureCode,
    readonly safeMessage: string,
    options?: ErrorOptions,
  ) {
    super(safeMessage, options);
    this.name = "ProcessorFailure";
  }
}

function logEvent(level: "info" | "error", event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requireNoError(
  error: { message: string } | null,
  code: FailureCode,
  safeMessage: string,
) {
  if (error) throw new ProcessorFailure(code, safeMessage, { cause: error });
}

function parseJobId(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const jobId = (value as { job_id?: unknown }).job_id;
  return typeof jobId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)
    ? jobId
    : null;
}

async function replaceParticipants(
  supabase: SupabaseClient,
  input: {
    emailId: string;
    userId: string;
    ingestion: Ingestion;
    parsed: ReturnType<typeof parseForwardedEmail>;
  },
) {
  const { error: deleteError } = await supabase
    .from("ei_participants")
    .delete()
    .eq("email_id", input.emailId)
    .in("source", ["forwarded_header", "postmark_envelope"]);
  requireNoError(deleteError, "PERSISTENCE_FAILED", "Generated participants could not be refreshed.");

  const rows: Array<Record<string, unknown>> = [];
  const groups = [
    ["from", input.parsed.original.sender.value ? [input.parsed.original.sender.value] : [], input.parsed.original.sender.confidence],
    ["to", input.parsed.original.recipients.value ?? [], input.parsed.original.recipients.confidence],
    ["cc", input.parsed.original.cc.value ?? [], input.parsed.original.cc.confidence],
  ] as const;
  for (const [role, participants, confidence] of groups) {
    participants.forEach((participant, position) => rows.push({
      id: crypto.randomUUID(),
      email_id: input.emailId,
      user_id: input.userId,
      role,
      display_name: participant.displayName,
      email_raw: participant.emailRaw,
      email_normalized: participant.emailNormalized,
      position,
      confidence,
      source: "forwarded_header",
    }));
  }
  rows.push({
    id: crypto.randomUUID(),
    email_id: input.emailId,
    user_id: input.userId,
    role: "forwarded_by",
    display_name: null,
    email_raw: input.ingestion.forwarding_sender_raw,
    email_normalized: input.ingestion.forwarding_sender_normalized,
    position: 0,
    confidence: 1,
    source: "postmark_envelope",
  });

  const { error: insertError } = rows.length
    ? await supabase.from("ei_participants").insert(rows)
    : { error: null };
  requireNoError(insertError, "PERSISTENCE_FAILED", "Generated participants could not be persisted.");
}

async function replaceForwardingNote(
  supabase: SupabaseClient,
  input: { emailId: string; userId: string; noteText: string | null },
) {
  const { error: deleteError } = await supabase
    .from("ei_annotations")
    .delete()
    .eq("email_id", input.emailId)
    .eq("source", "forwarding_note");
  requireNoError(deleteError, "PERSISTENCE_FAILED", "The generated forwarding note could not be refreshed.");
  if (!input.noteText) return;

  const { error: insertError } = await supabase.from("ei_annotations").insert({
    id: crypto.randomUUID(),
    email_id: input.emailId,
    user_id: input.userId,
    note_text: input.noteText,
    note_content_hash: await sha256(input.noteText),
    source: "forwarding_note",
  });
  requireNoError(insertError, "PERSISTENCE_FAILED", "The generated forwarding note could not be persisted.");
}

async function persistCandidates(
  supabase: SupabaseClient,
  input: {
    emailId: string;
    parserRunKey: string;
    parsed: ReturnType<typeof parseForwardedEmail>;
    protectedFields: ReturnType<typeof protectedParserFields>;
  },
) {
  const rows = parserCandidateRows(input.parsed, input.protectedFields);
  const { error: sameRunDeleteError } = await supabase
    .from("ei_field_candidates")
    .delete()
    .eq("email_id", input.emailId)
    .eq("parser_run_key", input.parserRunKey);
  requireNoError(sameRunDeleteError, "PERSISTENCE_FAILED", "Parser candidates could not be refreshed.");

  const parserFields = rows.map((row) => row.fieldName);
  if (parserFields.length) {
    const { error: unselectError } = await supabase
      .from("ei_field_candidates")
      .update({ is_selected: false })
      .eq("email_id", input.emailId)
      .in("field_name", parserFields)
      .neq("source", "manual");
    requireNoError(unselectError, "PERSISTENCE_FAILED", "Prior parser candidates could not be superseded.");
  }

  const { error: insertError } = await supabase.from("ei_field_candidates").insert(rows.map((row) => ({
    id: crypto.randomUUID(),
    email_id: input.emailId,
    field_name: row.fieldName,
    candidate_value_json: row.value,
    confidence: row.confidence,
    source: row.source,
    is_selected: row.isSelected,
    parser_run_key: input.parserRunKey,
  })));
  requireNoError(insertError, "PERSISTENCE_FAILED", "Fresh parser candidates could not be persisted.");
}

async function preserveAttachments(
  supabase: SupabaseClient,
  input: {
    emailId: string;
    userId: string;
    attachments: Awaited<ReturnType<typeof parseMimeMessage>>["attachments"];
    rejectedAttachments: Awaited<ReturnType<typeof parseMimeMessage>>["rejectedAttachments"];
  },
) {
  const { error: blockedDeleteError } = await supabase
    .from("ei_blocked_attachments")
    .delete()
    .eq("email_id", input.emailId);
  requireNoError(blockedDeleteError, "PERSISTENCE_FAILED", "Blocked attachment audit metadata could not be refreshed.");

  if (input.rejectedAttachments.length) {
    const { error: blockedInsertError } = await supabase.from("ei_blocked_attachments").insert(
      input.rejectedAttachments.map((attachment) => ({
        email_id: input.emailId,
        user_id: input.userId,
        filename: attachment.filename,
        declared_content_type: attachment.declaredContentType,
        detected_content_type: attachment.detectedContentType,
        byte_size: attachment.byteSize,
        reason: attachment.reason,
      })),
    );
    requireNoError(blockedInsertError, "PERSISTENCE_FAILED", "Blocked attachment audit metadata could not be persisted.");
  }

  for (const [index, attachment] of input.attachments.entries()) {
    const path = `${input.userId}/${input.emailId}/${String(index).padStart(3, "0")}-${attachment.checksum.slice(0, 16)}-${attachment.filename}`;
    const { error: uploadError } = await supabase.storage
      .from("attachments")
      .upload(path, attachment.bytes, {
        contentType: attachment.detectedContentType,
        upsert: true,
      });
    requireNoError(uploadError, "STORAGE_UPLOAD_FAILED", "An attachment could not be preserved in private Storage.");

    const { error: rowError } = await supabase.from("ei_attachments").upsert({
      email_id: input.emailId,
      user_id: input.userId,
      filename: attachment.filename,
      content_type: attachment.declaredContentType,
      detected_content_type: attachment.detectedContentType,
      byte_size: attachment.byteSize,
      checksum: attachment.checksum,
      storage_bucket: "attachments",
      storage_path: path,
    }, { onConflict: "email_id,storage_path" });
    requireNoError(rowError, "PERSISTENCE_FAILED", "Attachment metadata could not be persisted.");
  }
}

// D2 Sequence 1: every link in the raw email, extracted deterministically and
// classified by shape alone (no live fetch). parseMimeMessage deliberately
// discards the raw HTML (see mime-parser.ts), so this re-parses rawBytes with
// PostalMime directly to recover it -- the same approach raw-evidence.ts and
// scripts/harvest-email-links.mjs already use for the same reason. Best-effort:
// a bug here must never fail email ingestion, so processClaimedJob wraps this
// call in try/catch and only logs on failure.
async function persistLinkEvidence(
  supabase: SupabaseClient,
  input: { emailId: string; userId: string; rawBytes: Uint8Array },
) {
  const { error: deleteError } = await supabase
    .from("ei_email_link_evidence")
    .delete()
    .eq("email_id", input.emailId);
  requireNoError(deleteError, "PERSISTENCE_FAILED", "Prior link evidence could not be refreshed.");

  const parsed = await PostalMime.parse(input.rawBytes, { attachmentEncoding: "arraybuffer", rfc822Attachments: true });
  const links = extractLinksFromHtml(parsed.html || "", parsed.text || "");
  if (!links.length) return;

  const { error: insertError } = await supabase.from("ei_email_link_evidence").insert(
    links.map((link, index) => ({
      email_id: input.emailId,
      user_id: input.userId,
      raw_url: link.url,
      category: classifyEmailLink(link),
      label: link.label,
      position: index,
      is_browser_preview: isBrowserPreviewLabel(link.label),
    })),
  );
  requireNoError(insertError, "PERSISTENCE_FAILED", "Link evidence could not be persisted.");
}

async function processClaimedJob(
  supabase: SupabaseClient,
  job: ClaimedJob,
  state: { emailId: string | null },
) {
  const { data: ingestion, error: ingestionError } = await supabase
    .from("ei_ingestions")
    .select("id,user_id,forwarding_sender_raw,forwarding_sender_normalized,source_checksum,raw_eml_bucket,raw_eml_path,received_at")
    .eq("id", job.ingestion_id)
    .maybeSingle<Ingestion>();
  if (ingestionError || !ingestion?.user_id || !ingestion.raw_eml_bucket || !ingestion.raw_eml_path) {
    throw new ProcessorFailure("INGESTION_LOAD_FAILED", "The preserved ingestion metadata is unavailable.", { cause: ingestionError ?? undefined });
  }
  const userId = ingestion.user_id;

  const now = new Date().toISOString();
  const { error: processingError } = await supabase.from("ei_ingestions").update({
    status: "processing",
    processing_attempts: job.attempts,
    last_processing_at: now,
    failure_code: null,
    failure_message_safe: null,
    updated_at: now,
  }).eq("id", ingestion.id);
  requireNoError(processingError, "PERSISTENCE_FAILED", "The ingestion processing state could not be recorded.");

  const { data: rawBlob, error: downloadError } = await supabase.storage
    .from(ingestion.raw_eml_bucket)
    .download(ingestion.raw_eml_path);
  if (downloadError || !rawBlob) {
    throw new ProcessorFailure("RAW_EMAIL_DOWNLOAD_FAILED", "The preserved raw email could not be downloaded.", { cause: downloadError ?? undefined });
  }
  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  if (await sha256Bytes(rawBytes) !== ingestion.source_checksum) {
    throw new ProcessorFailure("RAW_EMAIL_CHECKSUM_MISMATCH", "The preserved raw email checksum did not match its ingestion record.");
  }

  let mime;
  try {
    mime = await parseMimeMessage(rawBytes);
  } catch (error) {
    if (error instanceof MimeProcessingError) {
      throw new ProcessorFailure(error.code, error.safeMessage, { cause: error });
    }
    throw new ProcessorFailure("MIME_PARSE_FAILED", "The preserved message could not be decoded as MIME.", { cause: error });
  }
  const parsed = parseForwardedEmail(mime.plainText);

  const { data: existing, error: existingError } = await supabase
    .from("ei_emails")
    .select("id,subject_raw,sent_at,original_sender_name,original_sender_email_raw,original_sender_email_normalized")
    .eq("ingestion_id", ingestion.id)
    .maybeSingle<ExistingEmail>();
  requireNoError(existingError, "PERSISTENCE_FAILED", "The prior parsed email could not be loaded.");

  let correctionFields: string[] = [];
  let selectedCandidates: Array<{ field_name: string; source: string; is_selected: boolean }> = [];
  if (existing) {
    const [correctionResult, candidateResult] = await Promise.all([
      supabase.from("ei_corrections").select("field_name").eq("email_id", existing.id),
      supabase.from("ei_field_candidates").select("field_name,source,is_selected").eq("email_id", existing.id).eq("is_selected", true),
    ]);
    requireNoError(correctionResult.error, "PERSISTENCE_FAILED", "Corrections could not be loaded before re-parsing.");
    requireNoError(candidateResult.error, "PERSISTENCE_FAILED", "Selected candidates could not be loaded before re-parsing.");
    correctionFields = (correctionResult.data ?? []).map((row: { field_name: string }) => row.field_name);
    selectedCandidates = candidateResult.data ?? [];
  }
  const protectedFields = protectedParserFields(correctionFields, selectedCandidates);
  const columns = preserveCorrectedColumns({ parsed, protectedFields, existing });
  const bodyText = parsed.original.bodyText.value;
  const bodyHash = await sha256(bodyText ?? "");
  const fingerprint = await createDeduplicationFingerprint({
    userId,
    messageId: parsed.original.messageId.value,
    subject: parsed.original.subject.value,
    sender: parsed.original.sender.value?.emailNormalized,
    sentAt: parsed.original.sentAt.value,
    bodyText,
  });
  const initialStatus = parsed.overallConfidence >= 0.7 && parsed.original.sender.value && bodyText
    ? "processed"
    : "needs_review";
  const emailId = existing?.id ?? crypto.randomUUID();
  state.emailId = emailId;

  const { data: persistedEmail, error: emailError } = await supabase.from("ei_emails").upsert({
    id: emailId,
    user_id: userId,
    ingestion_id: ingestion.id,
    original_message_id: parsed.original.messageId.value,
    subject_raw: columns.subjectRaw,
    subject_normalized: columns.subjectRaw?.trim().toLowerCase() ?? null,
    sent_at: columns.sentAt,
    received_at: ingestion.received_at,
    original_sender_name: columns.senderName,
    original_sender_email_raw: columns.senderEmailRaw,
    original_sender_email_normalized: columns.senderEmailNormalized,
    body_text: bodyText,
    body_content_hash: bodyHash,
    deduplication_fingerprint: fingerprint,
    parsing_status: initialStatus,
    overall_confidence: parsed.overallConfidence,
    duplicate_of_email_id: null,
    has_attachments: mime.attachments.length > 0,
    updated_at: now,
  }, { onConflict: "ingestion_id" })
    .select("id,subject_raw,sent_at,original_sender_name,original_sender_email_raw,body_text")
    .single<PersistedEmailSource>();
  if (emailError || !persistedEmail) {
    throw new ProcessorFailure("PERSISTENCE_FAILED", "The parsed email record could not be persisted.", { cause: emailError ?? undefined });
  }

  const { error: jobEmailError } = await supabase.from("ei_processing_jobs")
    .update({ email_id: emailId, updated_at: now })
    .eq("id", job.id)
    .eq("status", "processing");
  requireNoError(jobEmailError, "PERSISTENCE_FAILED", "The processing job could not be linked to its parsed email.");

  const { data: duplicate, error: duplicateError } = await supabase
    .from("ei_emails")
    .select("id,duplicate_of_email_id")
    .eq("user_id", userId)
    .eq("deduplication_fingerprint", fingerprint)
    .neq("id", emailId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  requireNoError(duplicateError, "PERSISTENCE_FAILED", "Exact duplicate detection could not be completed.");
  const duplicateCanonicalId = duplicate?.duplicate_of_email_id ?? duplicate?.id ?? null;
  const duplicateOfEmailId = duplicateCanonicalId === emailId ? null : duplicateCanonicalId;
  const terminalStatus = duplicateOfEmailId ? "duplicate" : initialStatus;
  if (duplicateOfEmailId) {
    const { error: duplicateUpdateError } = await supabase.from("ei_emails").update({
      parsing_status: "duplicate",
      duplicate_of_email_id: duplicateOfEmailId,
      updated_at: now,
    }).eq("id", emailId);
    requireNoError(duplicateUpdateError, "PERSISTENCE_FAILED", "The exact duplicate link could not be persisted.");
  }

  await replaceParticipants(supabase, { emailId, userId, ingestion, parsed });
  await replaceForwardingNote(supabase, { emailId, userId, noteText: parsed.note.text });
  await persistCandidates(supabase, {
    emailId,
    parserRunKey: `${job.id}:${job.attempts}`,
    parsed,
    protectedFields,
  });
  await preserveAttachments(supabase, {
    emailId,
    userId,
    attachments: mime.attachments,
    rejectedAttachments: mime.rejectedAttachments,
  });

  // Best-effort: link extraction must never fail the parse job.
  try {
    await persistLinkEvidence(supabase, { emailId, userId, rawBytes });
  } catch (linkEvidenceError) {
    logEvent("error", "email_intake_link_evidence_failed", {
      job_id: job.id,
      ingestion_id: ingestion.id,
      email_id: emailId,
      error: linkEvidenceError instanceof Error ? linkEvidenceError.message : String(linkEvidenceError),
    });
  }

  const completedAt = new Date().toISOString();
  const { error: ingestionCompleteError } = await supabase.from("ei_ingestions").update({
    status: terminalStatus,
    processing_attempts: job.attempts,
    last_processing_at: completedAt,
    failure_code: null,
    failure_message_safe: null,
    updated_at: completedAt,
  }).eq("id", ingestion.id);
  requireNoError(ingestionCompleteError, "PERSISTENCE_FAILED", "The ingestion terminal state could not be recorded.");

  const { error: jobCompleteError } = await supabase.from("ei_processing_jobs").update({
    email_id: emailId,
    status: "completed",
    completed_at: completedAt,
    failure_code: null,
    failure_message_safe: null,
    updated_at: completedAt,
  }).eq("id", job.id).eq("status", "processing");
  requireNoError(jobCompleteError, "PERSISTENCE_FAILED", "The processing job could not be completed.");

  // Preview generation is a separate derivative pipeline. A dispatch/enqueue
  // failure is logged for recovery but must never downgrade successful parsing.
  const previewSourceChecksum = await computeEmailPreviewSourceChecksum({
    sourceChecksum: ingestion.source_checksum,
    senderName: persistedEmail.original_sender_name,
    senderAddress: persistedEmail.original_sender_email_raw,
    subject: persistedEmail.subject_raw,
    sentAt: persistedEmail.sent_at,
    bodyText: persistedEmail.body_text,
  });
  const { data: previewJobId, error: previewEnqueueError } = await supabase.rpc("enqueue_ei_preview_job", {
    target_email_id: emailId,
    target_source_checksum: previewSourceChecksum,
    allow_failed_retry: false,
  });
  if (previewEnqueueError) {
    logEvent("error", "email_intake_preview_enqueue_failed", {
      job_id: job.id,
      ingestion_id: ingestion.id,
      email_id: emailId,
      generation_version: "safe-preview-v1",
      source_content_checksum: previewSourceChecksum,
      failure_code: "PREVIEW_PERSISTENCE_FAILED",
    });
  }

  // Lifecycle emails are best-effort account nudges, never a parsing gate.
  const lifecycleConfig = {
    serverToken: Deno.env.get("POSTMARK_SERVER_TOKEN") ?? "",
    fromEmail: Deno.env.get("POSTMARK_VERIFICATION_FROM_EMAIL") ?? "",
  };
  try {
    await maybeSendFirstUploadConfirmation(supabase, userId, lifecycleConfig);
    await maybeSendHalfNeedsReviewNudge(supabase, userId, lifecycleConfig);
  } catch (lifecycleError) {
    logEvent("error", "email_intake_lifecycle_dispatch_failed", {
      job_id: job.id,
      ingestion_id: ingestion.id,
      email_id: emailId,
      error: lifecycleError instanceof Error ? lifecycleError.message : String(lifecycleError),
    });
  }

  return {
    emailId,
    status: terminalStatus,
    attachmentCount: mime.attachments.length,
    blockedAttachmentCount: mime.rejectedAttachments.length,
    previewJobEnqueued: typeof previewJobId === "string",
  };
}

async function markFailed(
  supabase: SupabaseClient,
  job: ClaimedJob,
  state: { emailId: string | null },
  failure: ProcessorFailure,
) {
  const now = new Date().toISOString();
  const ingestionStatus = failure.code === "ATTACHMENT_LIMIT_EXCEEDED" ? "needs_review" : "failed";
  await supabase.from("ei_ingestions").update({
    status: ingestionStatus,
    failure_code: failure.code,
    failure_message_safe: failure.safeMessage,
    processing_attempts: job.attempts,
    last_processing_at: now,
    updated_at: now,
  }).eq("id", job.ingestion_id);
  if (state.emailId) {
    await supabase.from("ei_emails").update({
      parsing_status: ingestionStatus,
      updated_at: now,
    }).eq("id", state.emailId);
  }
  await supabase.from("ei_processing_jobs").update({
    email_id: state.emailId,
    status: "failed",
    completed_at: now,
    failure_code: failure.code,
    failure_message_safe: failure.safeMessage,
    updated_at: now,
  }).eq("id", job.id).eq("status", "processing");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data: authorized, error: authorizationError } = await supabase.rpc("verify_ei_processor_secret", {
    provided_secret: req.headers.get("x-processor-secret") ?? "",
  });
  if (authorizationError || authorized !== true) {
    logEvent("error", "email_intake_processor_unauthorized", { failure_code: "UNAUTHORIZED" });
    return new Response("Unauthorized", { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ status: "invalid_request" }, 400);
  }
  const jobId = parseJobId(body);
  if (!jobId) return jsonResponse({ status: "invalid_request" }, 422);

  const { data: claimedRows, error: claimError } = await supabase.rpc("claim_ei_processing_job", {
    target_job_id: jobId,
  });
  if (claimError) {
    logEvent("error", "email_intake_processor_claim_failed", { job_id: jobId, failure_code: "JOB_CLAIM_FAILED" });
    return jsonResponse({ status: "claim_failed" }, 500);
  }
  const job = (claimedRows as ClaimedJob[] | null)?.[0];
  if (!job) {
    logEvent("info", "email_intake_processor_claim_skipped", { job_id: jobId });
    return jsonResponse({ status: "already_claimed" });
  }

  const state = { emailId: job.email_id };
  logEvent("info", "email_intake_processor_claimed", {
    job_id: job.id,
    ingestion_id: job.ingestion_id,
    attempt: job.attempts,
  });
  try {
    const result = await processClaimedJob(supabase, job, state);
    logEvent("info", "email_intake_processor_completed", {
      job_id: job.id,
      ingestion_id: job.ingestion_id,
      email_id: result.emailId,
      ingestion_status: result.status,
      attachment_count: result.attachmentCount,
      preview_job_enqueued: result.previewJobEnqueued,
    });
    return jsonResponse({ status: "completed", ingestion_status: result.status });
  } catch (error) {
    const failure = error instanceof ProcessorFailure
      ? error
      : new ProcessorFailure("PERSISTENCE_FAILED", "Email processing did not complete.", { cause: error });
    await markFailed(supabase, job, state, failure);
    logEvent("error", "email_intake_processor_failed", {
      job_id: job.id,
      ingestion_id: job.ingestion_id,
      email_id: state.emailId,
      failure_code: failure.code,
    });
    return jsonResponse({ status: "failed", failure_code: failure.code });
  }
});
