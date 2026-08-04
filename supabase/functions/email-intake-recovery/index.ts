// Bounded stalled-job recovery for the Email Intake ingestion pipeline.
//
// This is a secondary safety net, not the primary trigger for processing: it
// only repairs two narrow, boundeded gaps left behind by crashed workers or a
// webhook delivery that failed between preservation and job enqueue.
// - "processing" jobs whose worker died mid-run (stalled past the threshold)
//   are requeued, or moved to dead_letter once their attempt budget is spent.
// - "preserved" ingestions with no processing job at all (an enqueue that
//   never happened) get one created.
//
// Every pass is bounded by BATCH_LIMIT so a single invocation can never scan
// or mutate an unbounded number of rows. Intended to be invoked on a schedule
// (e.g. pg_cron + pg_net) with a shared secret, not on every request.
import { createClient } from "npm:@supabase/supabase-js@^2";
import {
  computeEmailPreviewSourceChecksum,
  SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
} from "../_shared/email-preview.ts";

const BATCH_LIMIT = 25;
const STALL_MINUTES = 15;

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const expectedSecret = Deno.env.get("EI_RECOVERY_SECRET");
  const providedSecret = req.headers.get("x-recovery-secret");
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const stallCutoff = new Date(Date.now() - STALL_MINUTES * 60_000).toISOString();
  const { data: stalledJobs, error: stalledError } = await supabase
    .from("ei_processing_jobs")
    .select("id, email_id, job_type, attempts, max_attempts, preview_generation_version, preview_source_checksum")
    .eq("status", "processing")
    .lt("started_at", stallCutoff)
    .order("started_at", { ascending: true })
    .limit(BATCH_LIMIT);

  if (stalledError) {
    console.error("email-intake-recovery: stalled job scan failed", { error: stalledError.message });
    return new Response("Recovery scan failed", { status: 500 });
  }

  let recovered = 0;
  let deadLettered = 0;
  for (const job of stalledJobs ?? []) {
    const exhausted = job.attempts + 1 >= job.max_attempts;
    const isPreview = job.job_type === "generate_email_preview";
    const { error } = await supabase
      .from("ei_processing_jobs")
      .update(exhausted
        ? {
          status: "dead_letter",
          attempts: job.attempts + 1,
          failure_code: isPreview ? "PREVIEW_STALL_RECOVERY_EXHAUSTED" : "STALL_RECOVERY_EXHAUSTED",
          failure_message_safe: isPreview
            ? "The preview job stalled past its attempt budget and was moved to dead_letter."
            : "The job stalled past its attempt budget and was moved to dead_letter.",
          completed_at: new Date().toISOString(),
        }
        : {
          status: "queued",
          attempts: job.attempts + 1,
          started_at: null,
          available_at: new Date().toISOString(),
          failure_code: isPreview ? "PREVIEW_STALLED_RECOVERED" : "STALLED_RECOVERED",
          failure_message_safe: isPreview
            ? "The preview job stalled and was automatically requeued."
            : "The job stalled and was automatically requeued.",
        })
      .eq("id", job.id)
      .eq("status", "processing"); // guards against a race with the original worker finishing.

    if (error) {
      console.error("email-intake-recovery: job update failed", { job_id: job.id, error: error.message });
      continue;
    }
    if (isPreview && job.email_id && job.preview_generation_version && job.preview_source_checksum) {
      const completedAt = exhausted ? new Date().toISOString() : null;
      const { error: generationError } = await supabase
        .from("ei_preview_generations")
        .update({
          status: exhausted ? "failed" : "partial",
          failure_code: exhausted ? "PREVIEW_STALL_RECOVERY_EXHAUSTED" : "PREVIEW_STALLED_RECOVERED",
          failure_message_safe: exhausted
            ? "The preview job stalled past its attempt budget and was moved to dead_letter."
            : "The preview job stalled and was automatically requeued.",
          completed_at: completedAt,
          updated_at: new Date().toISOString(),
        })
        .eq("email_id", job.email_id)
        .eq("generation_version", job.preview_generation_version)
        .eq("source_content_checksum", job.preview_source_checksum)
        .neq("status", "completed");
      if (generationError) {
        console.error("email-intake-recovery: preview generation recovery update failed", {
          job_id: job.id,
          failure_code: "PREVIEW_PERSISTENCE_FAILED",
        });
      }
    }
    if (exhausted) deadLettered += 1;
    else recovered += 1;
  }

  // Preview retries use a bounded database timestamp backoff. Once due, touch
  // available_at so the Phase 4 update trigger redispatches without recovery
  // doing any sanitizing, rendering, or Storage work.
  const { data: duePreviewJobs, error: duePreviewError } = await supabase
    .from("ei_processing_jobs")
    .select("id")
    .eq("job_type", "generate_email_preview")
    .eq("status", "queued")
    .lte("available_at", new Date().toISOString())
    .order("available_at", { ascending: true })
    .limit(BATCH_LIMIT);
  let previewRedispatched = 0;
  if (duePreviewError) {
    console.error("email-intake-recovery: due preview scan failed", { failure_code: "PREVIEW_JOB_LOAD_FAILED" });
  } else {
    for (const dueJob of duePreviewJobs ?? []) {
      const { error } = await supabase.from("ei_processing_jobs")
        .update({ available_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", dueJob.id)
        .eq("status", "queued");
      if (!error) previewRedispatched += 1;
    }
  }

  // Gap-heal: a "preserved" ingestion should always have exactly one parse
  // job. Find preserved ingestions missing one and enqueue it.
  const { data: preservedIngestions, error: preservedError } = await supabase
    .from("ei_ingestions")
    .select("id, user_id")
    .eq("status", "preserved")
    .order("created_at", { ascending: true })
    .limit(BATCH_LIMIT * 4);

  if (preservedError) {
    console.error("email-intake-recovery: preserved ingestion scan failed", { error: preservedError.message });
    return new Response(JSON.stringify({ recovered, deadLettered, gapEnqueued: 0, previewRedispatched, previewGapEnqueued: 0 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  let gapEnqueued = 0;
  const candidateIds = (preservedIngestions ?? []).map((row) => row.id);
  if (candidateIds.length > 0) {
    const { data: existingJobs } = await supabase
      .from("ei_processing_jobs")
      .select("ingestion_id")
      .eq("job_type", "parse_forwarded_email")
      .in("ingestion_id", candidateIds);
    const withJob = new Set((existingJobs ?? []).map((row) => row.ingestion_id));
    const missing = (preservedIngestions ?? [])
      .filter((row) => !withJob.has(row.id))
      .slice(0, BATCH_LIMIT);

    for (const ingestion of missing) {
      const { error } = await supabase.from("ei_processing_jobs").insert({
        id: crypto.randomUUID(),
        user_id: ingestion.user_id,
        ingestion_id: ingestion.id,
        job_type: "parse_forwarded_email",
        status: "queued",
        attempts: 0,
        max_attempts: 3,
        available_at: new Date().toISOString(),
      });
      // 23505 = another recovery/webhook run already enqueued it concurrently.
      if (error && error.code !== "23505") {
        console.error("email-intake-recovery: gap enqueue failed", { ingestion_id: ingestion.id, error: error.message });
        continue;
      }
      gapEnqueued += 1;
    }
  }

  // Gap-heal eligible normalized emails that do not yet have the current
  // source/version generation. The service-role RPC owns concurrency and the
  // no-replacement rule for failed/dead-lettered source snapshots.
  const eligibleStatuses = ["processed", "needs_review", "duplicate"];
  const { count: eligibleCount, error: eligibleCountError } = await supabase
    .from("ei_emails")
    .select("id", { count: "exact", head: true })
    .in("parsing_status", eligibleStatuses);
  const previewScanWindow = BATCH_LIMIT * 4;
  const previewPageCount = Math.max(1, Math.ceil((eligibleCount ?? 0) / previewScanWindow));
  const previewPage = Math.floor(Date.now() / 60_000) % previewPageCount;
  const previewOffset = previewPage * previewScanWindow;
  const { data: eligibleEmails, error: eligibleError } = await supabase
    .from("ei_emails")
    .select("id,user_id,ingestion_id,original_sender_name,original_sender_email_raw,subject_raw,sent_at,body_text")
    .in("parsing_status", eligibleStatuses)
    .order("created_at", { ascending: true })
    .range(previewOffset, previewOffset + previewScanWindow - 1);
  let previewGapEnqueued = 0;
  if (eligibleCountError || eligibleError) {
    console.error("email-intake-recovery: eligible preview scan failed", { failure_code: "PREVIEW_EMAIL_LOAD_FAILED" });
  } else {
    const ingestionIds = (eligibleEmails ?? []).map((email) => email.ingestion_id);
    const { data: ingestions } = ingestionIds.length
      ? await supabase.from("ei_ingestions").select("id,user_id,source_checksum").in("id", ingestionIds)
      : { data: [] };
    const ingestionById = new Map((ingestions ?? []).map((ingestion) => [ingestion.id, ingestion]));
    for (const email of (eligibleEmails ?? []).slice(0, BATCH_LIMIT)) {
      const ingestion = ingestionById.get(email.ingestion_id);
      if (!ingestion || ingestion.user_id !== email.user_id) continue;
      const sourceChecksum = await computeEmailPreviewSourceChecksum({
        sourceChecksum: ingestion.source_checksum,
        senderName: email.original_sender_name,
        senderAddress: email.original_sender_email_raw,
        subject: email.subject_raw,
        sentAt: email.sent_at,
        bodyText: email.body_text,
      });
      const { data: currentGeneration } = await supabase.from("ei_preview_generations")
        .select("id")
        .eq("email_id", email.id)
        .eq("generation_version", SAFE_EMAIL_PREVIEW_GENERATION_VERSION)
        .eq("source_content_checksum", sourceChecksum)
        .maybeSingle();
      if (currentGeneration) continue;
      const { data: existingJob } = await supabase.from("ei_processing_jobs")
        .select("id")
        .eq("email_id", email.id)
        .eq("job_type", "generate_email_preview")
        .in("status", ["queued", "processing"])
        .maybeSingle();
      const { data: previewJobId, error } = await supabase.rpc("enqueue_ei_preview_job", {
        target_email_id: email.id,
        target_source_checksum: sourceChecksum,
        allow_failed_retry: false,
      });
      if (!error && previewJobId && !existingJob) previewGapEnqueued += 1;
    }
  }

  console.log("email-intake-recovery: pass complete", {
    recovered,
    deadLettered,
    gapEnqueued,
    previewRedispatched,
    previewGapEnqueued,
  });
  return new Response(JSON.stringify({
    recovered,
    deadLettered,
    gapEnqueued,
    previewRedispatched,
    previewGapEnqueued,
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
