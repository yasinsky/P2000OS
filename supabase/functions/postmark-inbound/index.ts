// Postmark inbound webhook receiver.
//
// Ingestion order (per the source-first principle): validate request, resolve
// the capture handle + sender, preserve the raw MIME to Storage, write the
// ei_ingestions row, only then acknowledge. Parsing, previews, and embeddings
// are deliberately not done here - they are separate durable-queue consumers
// added in a later phase.
import { createClient } from "npm:@supabase/supabase-js@^2";
import { z } from "npm:zod@^4.0.0";
import { extractCaptureHandle, extractCaptureTag } from "../_shared/capture-address.ts";
import {
  buildSafeEmailPreview,
  createRawEmailPreviewPath,
  renderEmailPreviewPng,
  type EmailPreviewSource,
} from "../_shared/email-preview.ts";

const EmailAddressFull = z.object({
  Email: z.string(),
  Name: z.string().optional(),
  MailboxHash: z.string().optional(),
});

const Attachment = z.object({
  Name: z.string(),
  Content: z.string(),
  ContentType: z.string(),
  ContentLength: z.number(),
  ContentID: z.string().optional(),
});

// Only the fields the pipeline currently depends on are required; Postmark's own
// docs note optional fields are not always present.
const PostmarkInboundPayload = z.object({
  MessageID: z.string(),
  From: z.string(),
  FromFull: EmailAddressFull.optional(),
  To: z.string(),
  ToFull: z.array(EmailAddressFull).optional(),
  Cc: z.string().optional(),
  CcFull: z.array(EmailAddressFull).optional(),
  OriginalRecipient: z.string().optional(),
  Subject: z.string().optional(),
  Date: z.string().optional(),
  TextBody: z.string().optional(),
  HtmlBody: z.string().optional(),
  StrippedTextReply: z.string().optional(),
  Headers: z.array(z.object({ Name: z.string(), Value: z.string() })).optional(),
  Attachments: z.array(Attachment).optional(),
  RawEmail: z.string().optional(),
  MailboxHash: z.string().optional(),
});

type PostmarkPayload = z.infer<typeof PostmarkInboundPayload>;

export function extractInboundCaptureHandle(
  payload: Pick<PostmarkPayload, "OriginalRecipient" | "To">,
  suffix = "hi",
): string | null {
  const recipient = payload.OriginalRecipient ?? payload.To;
  return extractCaptureHandle(recipient, suffix);
}

// Lowercase the domain only; local-part case and provider-specific quirks
// (e.g. Gmail dots) are preserved deliberately, per the normalization spec.
function normalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  const at = trimmed.lastIndexOf("@");
  if (at === -1) return trimmed.toLowerCase();
  return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`;
}

function extractSenderEmail(payload: PostmarkPayload): string {
  if (payload.FromFull?.Email) return payload.FromFull.Email;
  const angleMatch = payload.From.match(/<([^>]+)>/);
  return (angleMatch ? angleMatch[1] : payload.From).trim();
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Ensures exactly one parse job exists per ingestion. Safe to call again on a
// retried delivery: the unique (ingestion_id, job_type) index makes the insert
// a no-op if a job was already enqueued.
async function enqueueProcessingJob(
  supabase: ReturnType<typeof createClient>,
  ingestionId: string,
  userId: string,
) {
  const { error } = await supabase.from("ei_processing_jobs").insert({
    id: crypto.randomUUID(),
    user_id: userId,
    ingestion_id: ingestionId,
    job_type: "parse_forwarded_email",
    status: "queued",
    attempts: 0,
    max_attempts: 3,
    available_at: new Date().toISOString(),
  });
  // 23505 = unique violation on (ingestion_id, job_type): already enqueued.
  if (error && error.code !== "23505") {
    console.error("postmark-inbound: processing job enqueue failed", {
      ingestion_id: ingestionId,
      failure_code: "JOB_ENQUEUE_FAILED",
      error: error.message,
    });
  }
}

// Best-effort screenshot of the email exactly as Postmark delivered it (subject,
// from, date, and body as received, forwarding wrapper included) - independent of
// and prior to the parser, which only extracts the inner original message. Never
// throws: a failure here must never affect ingestion preservation or its ack.
async function generateRawEmailPreview(
  supabase: ReturnType<typeof createClient>,
  input: {
    ingestionId: string;
    userId: string;
    sourceChecksum: string;
    senderName: string | null;
    senderAddress: string | null;
    subject: string | null;
    sentAt: string | null;
    bodyText: string | null;
  },
) {
  const failRow = (code: string, message: string) => ({
    id: crypto.randomUUID(),
    ingestion_id: input.ingestionId,
    user_id: input.userId,
    status: "failed" as const,
    failure_code: code,
    failure_message_safe: message,
  });
  let row: Record<string, unknown>;
  try {
    const source: EmailPreviewSource = {
      sourceChecksum: input.sourceChecksum,
      senderName: input.senderName,
      senderAddress: input.senderAddress,
      subject: input.subject,
      sentAt: input.sentAt,
      bodyText: input.bodyText,
    };
    const generated = await buildSafeEmailPreview(source);
    const rendered = await renderEmailPreviewPng(generated.htmlBytes, generated.htmlChecksum, Deno.env);
    if (!rendered.ok) {
      row = failRow(rendered.code, rendered.message);
    } else {
      const path = createRawEmailPreviewPath({
        userId: input.userId,
        ingestionId: input.ingestionId,
        checksum: rendered.checksum,
      });
      const { error: uploadError } = await supabase.storage.from("email-previews")
        .upload(path, rendered.bytes, { contentType: "image/png", cacheControl: "0", upsert: false });
      row = uploadError
        ? failRow("PREVIEW_PNG_UPLOAD_FAILED", "The as-received screenshot could not be stored.")
        : {
          id: crypto.randomUUID(),
          ingestion_id: input.ingestionId,
          user_id: input.userId,
          status: "completed" as const,
          renderer_version: rendered.rendererVersion,
          checksum: rendered.checksum,
          storage_path: path,
          byte_size: rendered.bytes.byteLength,
          completed_at: new Date().toISOString(),
        };
    }
  } catch (error) {
    row = failRow(
      "PREVIEW_SANITIZATION_FAILED",
      error instanceof Error ? error.message.slice(0, 300) : "The as-received screenshot could not be generated.",
    );
  }
  const { error } = await supabase.from("ei_raw_email_previews").insert(row);
  if (error) {
    console.error("postmark-inbound: raw preview persistence failed", {
      ingestion_id: input.ingestionId,
      failure_code: "RAW_PREVIEW_PERSISTENCE_FAILED",
      error: error.message,
    });
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const expectedSecret = Deno.env.get("POSTMARK_WEBHOOK_SECRET");
  const providedSecret = new URL(req.url).searchParams.get("secret");
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const parsed = PostmarkInboundPayload.safeParse(body);
  if (!parsed.success) {
    console.error("postmark-inbound: payload validation failed", {
      issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
    });
    return new Response("Invalid payload", { status: 422 });
  }

  const payload = parsed.data;
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Idempotency: Postmark may retry. If this message was already ingested,
  // acknowledge without redoing any work.
  const { data: existingIngestion } = await supabase
    .from("ei_ingestions")
    .select("id, user_id, status")
    .eq("postmark_message_id", payload.MessageID)
    .maybeSingle();

  if (existingIngestion) {
    // Bounded recovery entry point: a prior delivery may have preserved the
    // source but crashed before the job was enqueued. Retrying self-heals
    // that gap instead of silently dropping the mail from processing.
    if (existingIngestion.status === "preserved") {
      await enqueueProcessingJob(supabase, existingIngestion.id, existingIngestion.user_id);
    }
    console.log("postmark-inbound: duplicate webhook delivery, already ingested", {
      message_id: payload.MessageID,
      ingestion_id: existingIngestion.id,
    });
    return new Response(JSON.stringify({ status: "already_ingested" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const captureSuffix = Deno.env.get("POSTMARK_CAPTURE_SUFFIX") ?? "hi";
  const captureHandle = extractInboundCaptureHandle(payload, captureSuffix);
  if (!captureHandle) {
    console.error("postmark-inbound: no capture handle in recipient", {
      message_id: payload.MessageID,
      failure_code: "UNKNOWN_CAPTURE_HANDLE",
    });
    return new Response(JSON.stringify({ status: "rejected" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: handleRow } = await supabase
    .from("ei_capture_handles")
    .select("user_id, status")
    .eq("handle", captureHandle)
    .eq("status", "active")
    .maybeSingle();

  if (!handleRow) {
    console.error("postmark-inbound: unknown or inactive capture handle", {
      message_id: payload.MessageID,
      failure_code: "UNKNOWN_CAPTURE_HANDLE",
    });
    return new Response(JSON.stringify({ status: "rejected" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const userId = handleRow.user_id as string;
  const senderRaw = extractSenderEmail(payload);
  const senderNormalized = normalizeEmail(senderRaw);

  const { data: enabledAddress } = await supabase
    .from("ei_verified_email_addresses")
    .select("id, is_verified")
    .eq("user_id", userId)
    .eq("email_normalized", senderNormalized)
    .is("disabled_at", null)
    .maybeSingle();

  // The security boundary is explicit sender verification: a row must both
  // exist (be enabled) and be verified through the secret-link email flow.
  const verifiedSender = Boolean(enabledAddress?.is_verified);

  // A valid, unexpired tag owned by this user is proof the owner asked for this mail (a download they
  // requested from a vendor). It stands in for sender verification; any other tag is ignored, so a wrong
  // or expired tag falls back to the normal rule instead of rejecting the mail.
  const tagToken = extractCaptureTag(payload.OriginalRecipient ?? payload.To)
    ?? (payload.MailboxHash && /^[a-z0-9]{16,32}$/i.test(payload.MailboxHash) ? payload.MailboxHash.toLowerCase() : null);
  let captureTagId: string | null = null;
  if (tagToken) {
    const { data: tagRow } = await supabase
      .from("ei_capture_tags")
      .select("id, expires_at")
      .eq("token", tagToken)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle();
    if (tagRow && new Date(tagRow.expires_at as string).getTime() > Date.now()) captureTagId = tagRow.id as string;
  }
  const canProcessSender = verifiedSender || captureTagId !== null;

  if (!payload.RawEmail) {
    console.error("postmark-inbound: RawEmail missing from payload", {
      message_id: payload.MessageID,
      failure_code: "RAW_EMAIL_MISSING",
    });
    // Retryable: fix is enabling "Include raw email content" in Postmark, not a
    // transient error, but we still signal failure so retries surface loudly
    // instead of silently dropping mail.
    return new Response("Raw email content missing", { status: 500 });
  }

  const rawBytes = new TextEncoder().encode(payload.RawEmail);
  const sourceChecksum = await sha256Hex(payload.RawEmail);
  const ingestionId = crypto.randomUUID();
  const rawEmlPath = `${userId}/${ingestionId}/source.eml`;

  const { error: uploadError } = await supabase.storage
    .from("raw-emails")
    .upload(rawEmlPath, rawBytes, { contentType: "message/rfc822", upsert: false });

  if (uploadError) {
    console.error("postmark-inbound: raw email storage upload failed", {
      message_id: payload.MessageID,
      failure_code: "RAW_EMAIL_STORAGE_FAILED",
      error: uploadError.message,
    });
    return new Response("Raw email storage failed", { status: 500 });
  }

  // Best-effort debugging artifact; never blocks preservation of the raw source.
  const payloadText = JSON.stringify(body);
  const payloadChecksum = await sha256Hex(payloadText);
  const payloadPath = `${userId}/${ingestionId}/postmark-payload.json`;
  const { error: payloadUploadError } = await supabase.storage
    .from("processing-artifacts")
    .upload(payloadPath, payloadText, { contentType: "application/json", upsert: false });

  const status = canProcessSender ? "preserved" : "quarantined";
  const quarantineReason = canProcessSender ? null : "UNVERIFIED_FORWARDER";

  const { error: insertError } = await supabase.from("ei_ingestions").insert({
    id: ingestionId,
    user_id: userId,
    source_type: "postmark",
    postmark_message_id: payload.MessageID,
    postmark_mailbox_hash: payload.MailboxHash ?? null,
    inbound_recipient: payload.OriginalRecipient ?? payload.To,
    forwarding_sender_raw: senderRaw,
    forwarding_sender_normalized: senderNormalized,
    source_checksum: sourceChecksum,
    source_bytes: rawBytes.byteLength,
    raw_eml_bucket: "raw-emails",
    raw_eml_path: rawEmlPath,
    postmark_payload_bucket: payloadUploadError ? null : "processing-artifacts",
    postmark_payload_path: payloadUploadError ? null : payloadPath,
    postmark_payload_checksum: payloadUploadError ? null : payloadChecksum,
    received_at: payload.Date ? new Date(payload.Date).toISOString() : new Date().toISOString(),
    status,
    quarantine_reason: quarantineReason,
    capture_tag_id: captureTagId,
  });

  if (insertError) {
    // Unique violation on postmark_message_id means a concurrent retry won the
    // race and already created the row - treat as a successful duplicate ack.
    if (insertError.code === "23505") {
      console.log("postmark-inbound: concurrent duplicate insert, already ingested", {
        message_id: payload.MessageID,
      });
      return new Response(JSON.stringify({ status: "already_ingested" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    console.error("postmark-inbound: ingestion row insert failed", {
      message_id: payload.MessageID,
      failure_code: "INGESTION_WRITE_FAILED",
      error: insertError.message,
    });
    return new Response("Ingestion persistence failed", { status: 500 });
  }

  if (canProcessSender) {
    await enqueueProcessingJob(supabase, ingestionId, userId);
    try {
      await generateRawEmailPreview(supabase, {
        ingestionId,
        userId,
        sourceChecksum,
        senderName: payload.FromFull?.Name?.trim() || null,
        senderAddress: senderRaw,
        subject: payload.Subject?.trim() || null,
        sentAt: payload.Date ? new Date(payload.Date).toISOString() : null,
        bodyText: payload.TextBody?.trim()
          || (payload.HtmlBody ? payload.HtmlBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "")
          || null,
      });
    } catch (error) {
      console.error("postmark-inbound: raw preview generation threw", {
        ingestion_id: ingestionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  console.log("postmark-inbound: preserved", {
    message_id: payload.MessageID,
    ingestion_id: ingestionId,
    status,
    attachment_count: payload.Attachments?.length ?? 0,
  });

  return new Response(JSON.stringify({ status: "accepted", ingestion_status: status }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
