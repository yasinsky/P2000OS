import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import {
  buildSafeEmailPreview,
  computeEmailPreviewSourceChecksum,
  createEmailPreviewArtifactPath,
  PreviewPolicyError,
  SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
  SAFE_EMAIL_PREVIEW_HEIGHT,
  SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES,
  SAFE_EMAIL_PREVIEW_WIDTH,
  sha256Hex,
  validateEmailPreviewPng,
  type EmailPreviewSource,
} from "../_shared/email-preview.ts";

type SupabaseClient = ReturnType<typeof createClient>;

type PreviewFailureCode =
  | "PREVIEW_JOB_LOAD_FAILED"
  | "PREVIEW_EMAIL_LOAD_FAILED"
  | "PREVIEW_INPUT_STALE"
  | "PREVIEW_SANITIZATION_FAILED"
  | "PREVIEW_SANITIZER_POLICY_VIOLATION"
  | "PREVIEW_HTML_LIMIT_EXCEEDED"
  | "PREVIEW_HTML_UPLOAD_FAILED"
  | "PREVIEW_RENDERER_UNAVAILABLE"
  | "PREVIEW_RENDERER_REJECTED"
  | "PREVIEW_RENDERER_TIMEOUT"
  | "PREVIEW_PNG_INVALID"
  | "PREVIEW_PNG_LIMIT_EXCEEDED"
  | "PREVIEW_PNG_UPLOAD_FAILED"
  | "PREVIEW_ARTIFACT_CONFLICT"
  | "PREVIEW_PERSISTENCE_FAILED";

type ClaimedPreviewJob = {
  id: string;
  user_id: string | null;
  email_id: string | null;
  ingestion_id: string;
  attempts: number;
  max_attempts: number;
  preview_generation_version: string | null;
  preview_source_checksum: string | null;
};

type EmailRow = {
  id: string;
  user_id: string;
  ingestion_id: string;
  original_sender_name: string | null;
  original_sender_email_raw: string | null;
  subject_raw: string | null;
  sent_at: string | null;
  body_text: string | null;
  parsing_status: string;
};

type IngestionRow = {
  id: string;
  user_id: string | null;
  source_checksum: string;
  status: string;
};

type GenerationRow = {
  id: string;
  status: "processing" | "partial" | "completed" | "failed";
  renderer_version: string | null;
};

type ArtifactType = "sanitized_html" | "record_png";

type ArtifactRow = {
  id: string;
  artifact_type: ArtifactType;
  content_type: string;
  storage_bucket: string;
  storage_path: string;
  checksum: string;
  byte_size: number;
  width_px: number | null;
  height_px: number | null;
};

class PreviewProcessorFailure extends Error {
  constructor(
    readonly code: PreviewFailureCode,
    readonly safeMessage: string,
    readonly transient = false,
    options?: ErrorOptions,
  ) {
    super(safeMessage, options);
    this.name = "PreviewProcessorFailure";
  }
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function logEvent(level: "info" | "error", event: string, fields: Record<string, unknown>) {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

function parseJobId(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const jobId = (value as { job_id?: unknown }).job_id;
  return typeof jobId === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)
    ? jobId
    : null;
}

function asProcessorFailure(error: unknown) {
  if (error instanceof PreviewProcessorFailure) return error;
  if (error instanceof PreviewPolicyError) {
    return new PreviewProcessorFailure(error.code, error.safeMessage, false, { cause: error });
  }
  return new PreviewProcessorFailure(
    "PREVIEW_PERSISTENCE_FAILED",
    "The preview generation did not complete.",
    true,
    { cause: error },
  );
}

async function loadSource(
  supabase: SupabaseClient,
  job: ClaimedPreviewJob,
): Promise<{ email: EmailRow; ingestion: IngestionRow; source: EmailPreviewSource; checksum: string }> {
  if (!job.email_id || !job.user_id) {
    throw new PreviewProcessorFailure("PREVIEW_JOB_LOAD_FAILED", "The preview job identifiers were incomplete.");
  }
  const [{ data: email, error: emailError }, { data: ingestion, error: ingestionError }] = await Promise.all([
    supabase.from("ei_emails")
      .select("id,user_id,ingestion_id,original_sender_name,original_sender_email_raw,subject_raw,sent_at,body_text,parsing_status")
      .eq("id", job.email_id)
      .maybeSingle<EmailRow>(),
    supabase.from("ei_ingestions")
      .select("id,user_id,source_checksum,status")
      .eq("id", job.ingestion_id)
      .maybeSingle<IngestionRow>(),
  ]);
  if (emailError || ingestionError || !email || !ingestion) {
    throw new PreviewProcessorFailure(
      "PREVIEW_EMAIL_LOAD_FAILED",
      "The parsed email required for this preview was unavailable.",
      false,
      { cause: emailError ?? ingestionError ?? undefined },
    );
  }
  if (
    email.user_id !== job.user_id
    || ingestion.user_id !== job.user_id
    || email.ingestion_id !== job.ingestion_id
    || !["processed", "needs_review", "duplicate"].includes(email.parsing_status)
  ) {
    throw new PreviewProcessorFailure(
      "PREVIEW_EMAIL_LOAD_FAILED",
      "The preview job did not match an eligible tenant-owned parsed email.",
    );
  }
  const source: EmailPreviewSource = {
    sourceChecksum: ingestion.source_checksum,
    senderName: email.original_sender_name,
    senderAddress: email.original_sender_email_raw,
    subject: email.subject_raw,
    sentAt: email.sent_at,
    bodyText: email.body_text,
  };
  return { email, ingestion, source, checksum: await computeEmailPreviewSourceChecksum(source) };
}

async function getOrCreateGeneration(
  supabase: SupabaseClient,
  job: ClaimedPreviewJob,
): Promise<GenerationRow> {
  const query = () => supabase.from("ei_preview_generations")
    .select("id,status,renderer_version")
    .eq("email_id", job.email_id!)
    .eq("generation_version", SAFE_EMAIL_PREVIEW_GENERATION_VERSION)
    .eq("source_content_checksum", job.preview_source_checksum!)
    .maybeSingle<GenerationRow>();
  const existing = await query();
  if (existing.error) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "The preview generation ledger could not be loaded.",
      true,
      { cause: existing.error },
    );
  }
  if (existing.data) {
    if (existing.data.status !== "completed") {
      const { error } = await supabase.from("ei_preview_generations").update({
        status: "processing",
        failure_code: null,
        failure_message_safe: null,
        completed_at: null,
        updated_at: new Date().toISOString(),
      }).eq("id", existing.data.id);
      if (error) {
        throw new PreviewProcessorFailure(
          "PREVIEW_PERSISTENCE_FAILED",
          "The preview generation state could not be resumed.",
          true,
          { cause: error },
        );
      }
    }
    return existing.data;
  }

  const generation: GenerationRow = {
    id: crypto.randomUUID(),
    status: "processing",
    renderer_version: null,
  };
  const { error } = await supabase.from("ei_preview_generations").insert({
    id: generation.id,
    email_id: job.email_id,
    user_id: job.user_id,
    generation_version: SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
    source_content_checksum: job.preview_source_checksum,
    status: "processing",
    width_px: SAFE_EMAIL_PREVIEW_WIDTH,
    height_px: SAFE_EMAIL_PREVIEW_HEIGHT,
  });
  if (error && error.code !== "23505") {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "The preview generation ledger could not be created.",
      true,
      { cause: error },
    );
  }
  if (error) {
    const raced = await query();
    if (raced.error || !raced.data) {
      throw new PreviewProcessorFailure(
        "PREVIEW_PERSISTENCE_FAILED",
        "The concurrent preview generation could not be loaded.",
        true,
        { cause: raced.error ?? undefined },
      );
    }
    return raced.data;
  }
  return generation;
}

async function inspectStoredObject(
  supabase: SupabaseClient,
  artifact: { storagePath: string; checksum: string; byteSize: number },
) {
  const { data, error } = await supabase.storage.from("email-previews").download(artifact.storagePath);
  if (error || !data) return "missing" as const;
  const bytes = new Uint8Array(await data.arrayBuffer());
  return bytes.byteLength === artifact.byteSize && await sha256Hex(bytes) === artifact.checksum
    ? "match" as const
    : "conflict" as const;
}

async function uploadImmutableArtifact(
  supabase: SupabaseClient,
  input: {
    generationId: string;
    emailId: string;
    userId: string;
    sourceContentChecksum: string;
    artifactType: ArtifactType;
    contentType: string;
    bytes: Uint8Array;
    checksum: string;
    width: number | null;
    height: number | null;
  },
) {
  const path = createEmailPreviewArtifactPath({
    userId: input.userId,
    emailId: input.emailId,
    sourceContentChecksum: input.sourceContentChecksum,
    artifactType: input.artifactType,
    artifactChecksum: input.checksum,
  });
  const { data: existing, error: existingError } = await supabase.from("ei_preview_artifacts")
    .select("id,artifact_type,content_type,storage_bucket,storage_path,checksum,byte_size,width_px,height_px")
    .eq("preview_generation_id", input.generationId)
    .eq("artifact_type", input.artifactType)
    .maybeSingle<ArtifactRow>();
  if (existingError) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "Preview artifact metadata could not be loaded.",
      true,
      { cause: existingError },
    );
  }
  if (existing) {
    const metadataMatches = existing.storage_bucket === "email-previews"
      && existing.storage_path === path
      && existing.content_type === input.contentType
      && existing.checksum === input.checksum
      && Number(existing.byte_size) === input.bytes.byteLength
      && existing.width_px === input.width
      && existing.height_px === input.height;
    if (!metadataMatches) {
      throw new PreviewProcessorFailure(
        "PREVIEW_ARTIFACT_CONFLICT",
        "Existing preview artifact metadata did not match the generated bytes.",
      );
    }
    const objectState = await inspectStoredObject(supabase, {
      storagePath: path,
      checksum: input.checksum,
      byteSize: input.bytes.byteLength,
    });
    if (objectState === "match") return existing;
    if (objectState === "conflict") {
      throw new PreviewProcessorFailure(
        "PREVIEW_ARTIFACT_CONFLICT",
        "Existing preview artifact bytes did not match their immutable metadata.",
      );
    }
  }

  const { error: uploadError } = await supabase.storage.from("email-previews").upload(path, input.bytes, {
    contentType: input.contentType,
    cacheControl: "0",
    upsert: false,
  });
  if (uploadError) {
    const objectState = await inspectStoredObject(supabase, {
      storagePath: path,
      checksum: input.checksum,
      byteSize: input.bytes.byteLength,
    });
    if (objectState === "conflict") {
      throw new PreviewProcessorFailure(
        "PREVIEW_ARTIFACT_CONFLICT",
        "A stored preview object existed at the immutable path with different bytes.",
      );
    }
    if (objectState !== "match") {
      const code = input.artifactType === "sanitized_html"
        ? "PREVIEW_HTML_UPLOAD_FAILED"
        : "PREVIEW_PNG_UPLOAD_FAILED";
      throw new PreviewProcessorFailure(
        code,
        `The ${input.artifactType === "sanitized_html" ? "HTML" : "PNG"} preview could not be stored.`,
        true,
        { cause: uploadError },
      );
    }
  }
  if (existing) return existing;

  const row = {
    id: crypto.randomUUID(),
    preview_generation_id: input.generationId,
    email_id: input.emailId,
    user_id: input.userId,
    artifact_type: input.artifactType,
    content_type: input.contentType,
    storage_bucket: "email-previews",
    storage_path: path,
    checksum: input.checksum,
    byte_size: input.bytes.byteLength,
    width_px: input.width,
    height_px: input.height,
  };
  const { error: rowError } = await supabase.from("ei_preview_artifacts").insert(row);
  if (rowError && rowError.code !== "23505") {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "Preview artifact metadata could not be persisted.",
      true,
      { cause: rowError },
    );
  }
  if (rowError) {
    const { data: raced } = await supabase.from("ei_preview_artifacts")
      .select("checksum,byte_size,storage_path")
      .eq("preview_generation_id", input.generationId)
      .eq("artifact_type", input.artifactType)
      .maybeSingle();
    if (
      raced?.checksum !== input.checksum
      || Number(raced?.byte_size) !== input.bytes.byteLength
      || raced?.storage_path !== path
    ) {
      throw new PreviewProcessorFailure(
        "PREVIEW_ARTIFACT_CONFLICT",
        "A concurrent preview artifact did not match the generated bytes.",
      );
    }
  }
  return row;
}

async function readBoundedRendererBody(response: Response) {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES) {
        await reader.cancel();
        throw new PreviewProcessorFailure(
          "PREVIEW_PNG_LIMIT_EXCEEDED",
          "The rendered PNG exceeded the 8 MiB limit.",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function renderPng(htmlBytes: Uint8Array, htmlChecksum: string) {
  const rendererUrl = Deno.env.get("EMAIL_PREVIEW_RENDERER_URL");
  const rendererSecret = Deno.env.get("EI_PREVIEW_RENDERER_SECRET");
  if (!rendererUrl || !rendererSecret || !/^https:\/\//.test(rendererUrl)) {
    throw new PreviewProcessorFailure(
      "PREVIEW_RENDERER_UNAVAILABLE",
      "The isolated preview renderer is not configured.",
      true,
    );
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(rendererUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "x-renderer-secret": rendererSecret,
        "x-generation-version": SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
        "x-html-sha256": htmlChecksum,
        "x-preview-width": String(SAFE_EMAIL_PREVIEW_WIDTH),
        "x-preview-height": String(SAFE_EMAIL_PREVIEW_HEIGHT),
      },
      body: htmlBytes.slice().buffer,
      redirect: "error",
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = controller.signal.aborted;
    throw new PreviewProcessorFailure(
      timedOut ? "PREVIEW_RENDERER_TIMEOUT" : "PREVIEW_RENDERER_UNAVAILABLE",
      timedOut ? "The isolated preview renderer timed out." : "The isolated preview renderer could not be reached.",
      true,
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    throw new PreviewProcessorFailure(
      "PREVIEW_RENDERER_REJECTED",
      "The isolated preview renderer rejected the generation request.",
      response.status === 408 || response.status === 429 || response.status >= 500,
    );
  }
  if (response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "image/png") {
    throw new PreviewProcessorFailure("PREVIEW_PNG_INVALID", "The renderer did not return PNG content.");
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES) {
    throw new PreviewProcessorFailure("PREVIEW_PNG_LIMIT_EXCEEDED", "The rendered PNG exceeded the 8 MiB limit.");
  }
  const bytes = await readBoundedRendererBody(response);
  try {
    validateEmailPreviewPng(bytes);
  } catch (error) {
    throw asProcessorFailure(error);
  }
  const rendererVersion = response.headers.get("x-renderer-version")?.trim() ?? "";
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(rendererVersion)) {
    throw new PreviewProcessorFailure("PREVIEW_PNG_INVALID", "The renderer version metadata was invalid.");
  }
  return { bytes, checksum: await sha256Hex(bytes), rendererVersion };
}

async function enqueueCurrentSource(supabase: SupabaseClient, emailId: string, checksum: string) {
  const { error } = await supabase.rpc("enqueue_ei_preview_job", {
    target_email_id: emailId,
    target_source_checksum: checksum,
    allow_failed_retry: false,
  });
  if (error) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "Fresh preview work could not be enqueued after an input change.",
      true,
      { cause: error },
    );
  }
}

async function processClaimedJob(
  supabase: SupabaseClient,
  job: ClaimedPreviewJob,
  state: { generationId: string | null; htmlPersisted: boolean },
) {
  if (
    job.preview_generation_version !== SAFE_EMAIL_PREVIEW_GENERATION_VERSION
    || !job.preview_source_checksum
  ) {
    throw new PreviewProcessorFailure("PREVIEW_JOB_LOAD_FAILED", "The preview job policy metadata was invalid.");
  }
  const loaded = await loadSource(supabase, job);
  if (loaded.checksum !== job.preview_source_checksum) {
    throw new PreviewProcessorFailure("PREVIEW_INPUT_STALE", "The parsed email changed before preview generation began.");
  }
  const generation = await getOrCreateGeneration(supabase, job);
  state.generationId = generation.id;
  if (generation.status === "completed") {
    const { count, error } = await supabase.from("ei_preview_artifacts")
      .select("id", { count: "exact", head: true })
      .eq("preview_generation_id", generation.id);
    if (error || count !== 2) {
      throw new PreviewProcessorFailure(
        "PREVIEW_ARTIFACT_CONFLICT",
        "The completed preview generation did not contain its paired artifacts.",
      );
    }
    const completedAt = new Date().toISOString();
    const { error: jobError } = await supabase.from("ei_processing_jobs").update({
      status: "completed",
      completed_at: completedAt,
      failure_code: null,
      failure_message_safe: null,
      updated_at: completedAt,
    }).eq("id", job.id).eq("status", "processing");
    if (jobError) {
      throw new PreviewProcessorFailure(
        "PREVIEW_PERSISTENCE_FAILED",
        "The reused preview job could not be completed.",
        true,
        { cause: jobError },
      );
    }
    return { generationId: generation.id, rendererVersion: generation.renderer_version, reused: true };
  }

  const generated = await buildSafeEmailPreview(loaded.source);
  if (generated.sourceContentChecksum !== job.preview_source_checksum) {
    throw new PreviewProcessorFailure("PREVIEW_INPUT_STALE", "The parsed email changed during preview generation.");
  }
  await uploadImmutableArtifact(supabase, {
    generationId: generation.id,
    emailId: loaded.email.id,
    userId: loaded.email.user_id,
    sourceContentChecksum: generated.sourceContentChecksum,
    artifactType: "sanitized_html",
    contentType: "text/html; charset=utf-8",
    bytes: generated.htmlBytes,
    checksum: generated.htmlChecksum,
    width: null,
    height: null,
  });
  state.htmlPersisted = true;
  const { error: partialError } = await supabase.from("ei_preview_generations").update({
    status: "partial",
    updated_at: new Date().toISOString(),
  }).eq("id", generation.id).neq("status", "completed");
  if (partialError) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "The partial preview generation state could not be recorded.",
      true,
      { cause: partialError },
    );
  }

  const png = await renderPng(generated.htmlBytes, generated.htmlChecksum);
  await uploadImmutableArtifact(supabase, {
    generationId: generation.id,
    emailId: loaded.email.id,
    userId: loaded.email.user_id,
    sourceContentChecksum: generated.sourceContentChecksum,
    artifactType: "record_png",
    contentType: "image/png",
    bytes: png.bytes,
    checksum: png.checksum,
    width: SAFE_EMAIL_PREVIEW_WIDTH,
    height: SAFE_EMAIL_PREVIEW_HEIGHT,
  });

  const current = await loadSource(supabase, job);
  if (current.checksum !== job.preview_source_checksum) {
    throw new PreviewProcessorFailure("PREVIEW_INPUT_STALE", "The parsed email changed before preview completion.");
  }
  const completedAt = new Date().toISOString();
  const { error: generationError } = await supabase.from("ei_preview_generations").update({
    status: "completed",
    renderer_version: png.rendererVersion,
    failure_code: null,
    failure_message_safe: null,
    completed_at: completedAt,
    updated_at: completedAt,
  }).eq("id", generation.id).in("status", ["processing", "partial"]);
  if (generationError) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "The preview generation could not be completed.",
      true,
      { cause: generationError },
    );
  }
  const { error: jobError } = await supabase.from("ei_processing_jobs").update({
    status: "completed",
    completed_at: completedAt,
    failure_code: null,
    failure_message_safe: null,
    updated_at: completedAt,
  }).eq("id", job.id).eq("status", "processing");
  if (jobError) {
    throw new PreviewProcessorFailure(
      "PREVIEW_PERSISTENCE_FAILED",
      "The preview job could not be completed.",
      true,
      { cause: jobError },
    );
  }
  return {
    generationId: generation.id,
    rendererVersion: png.rendererVersion,
    htmlSize: generated.htmlBytes.byteLength,
    htmlChecksum: generated.htmlChecksum,
    pngSize: png.bytes.byteLength,
    pngChecksum: png.checksum,
    reused: false,
  };
}

async function recordFailure(
  supabase: SupabaseClient,
  job: ClaimedPreviewJob,
  state: { generationId: string | null; htmlPersisted: boolean },
  failure: PreviewProcessorFailure,
) {
  const now = new Date();
  const canRetry = failure.transient && job.attempts < job.max_attempts;
  const jobStatus = canRetry ? "queued" : failure.transient ? "dead_letter" : "failed";
  const generationStatus = canRetry ? state.htmlPersisted ? "partial" : "processing" : "failed";
  if (state.generationId) {
    await supabase.from("ei_preview_generations").update({
      status: generationStatus,
      failure_code: failure.code,
      failure_message_safe: failure.safeMessage,
      completed_at: canRetry ? null : now.toISOString(),
      updated_at: now.toISOString(),
    }).eq("id", state.generationId).neq("status", "completed");
  }
  const retrySeconds = Math.min(300, 15 * (2 ** Math.max(0, job.attempts - 1)));
  await supabase.from("ei_processing_jobs").update({
    status: jobStatus,
    started_at: canRetry ? null : undefined,
    completed_at: canRetry ? null : now.toISOString(),
    available_at: canRetry ? new Date(now.getTime() + retrySeconds * 1000).toISOString() : undefined,
    failure_code: failure.code,
    failure_message_safe: failure.safeMessage,
    updated_at: now.toISOString(),
  }).eq("id", job.id).eq("status", "processing");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data: authorized, error: authorizationError } = await supabase.rpc(
    "verify_ei_preview_processor_secret",
    { provided_secret: req.headers.get("x-preview-processor-secret") ?? "" },
  );
  if (authorizationError || authorized !== true) {
    logEvent("error", "email_preview_processor_unauthorized", { failure_code: "UNAUTHORIZED" });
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
  const { data: claimedRows, error: claimError } = await supabase.rpc("claim_ei_preview_job", {
    target_job_id: jobId,
  });
  if (claimError) {
    logEvent("error", "email_preview_processor_claim_failed", {
      job_id: jobId,
      failure_code: "PREVIEW_JOB_LOAD_FAILED",
    });
    return jsonResponse({ status: "claim_failed" }, 500);
  }
  const job = (claimedRows as ClaimedPreviewJob[] | null)?.[0];
  if (!job) return jsonResponse({ status: "already_claimed" });

  const state = { generationId: null as string | null, htmlPersisted: false };
  logEvent("info", "email_preview_processor_claimed", {
    job_id: job.id,
    ingestion_id: job.ingestion_id,
    email_id: job.email_id,
    attempt: job.attempts,
    generation_version: job.preview_generation_version,
    source_content_checksum: job.preview_source_checksum,
  });
  try {
    const result = await processClaimedJob(supabase, job, state);
    logEvent("info", "email_preview_processor_completed", {
      job_id: job.id,
      ingestion_id: job.ingestion_id,
      email_id: job.email_id,
      generation_id: result.generationId,
      generation_version: SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
      renderer_version: result.rendererVersion,
      html_byte_size: "htmlSize" in result ? result.htmlSize : undefined,
      html_checksum: "htmlChecksum" in result ? result.htmlChecksum : undefined,
      png_byte_size: "pngSize" in result ? result.pngSize : undefined,
      png_checksum: "pngChecksum" in result ? result.pngChecksum : undefined,
      reused: result.reused,
      status: "completed",
    });
    return jsonResponse({ status: "completed" });
  } catch (error) {
    const failure = asProcessorFailure(error);
    await recordFailure(supabase, job, state, failure);
    if (failure.code === "PREVIEW_INPUT_STALE" && job.email_id) {
      try {
        const current = await loadSource(supabase, job);
        if (current.checksum !== job.preview_source_checksum) {
          await enqueueCurrentSource(supabase, current.email.id, current.checksum);
        }
      } catch {
        // The stable stale failure below remains the authoritative safe state.
      }
    }
    logEvent("error", "email_preview_processor_failed", {
      job_id: job.id,
      ingestion_id: job.ingestion_id,
      email_id: job.email_id,
      generation_id: state.generationId,
      generation_version: job.preview_generation_version,
      source_content_checksum: job.preview_source_checksum,
      attempt: job.attempts,
      failure_code: failure.code,
      status: failure.transient && job.attempts < job.max_attempts ? "queued" : failure.transient ? "dead_letter" : "failed",
    });
    return jsonResponse({
      status: failure.transient && job.attempts < job.max_attempts ? "retry_scheduled" : "failed",
      failure_code: failure.code,
    });
  }
});
