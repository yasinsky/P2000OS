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
    .select("id, attempts, max_attempts")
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
    const { error } = await supabase
      .from("ei_processing_jobs")
      .update(exhausted
        ? {
          status: "dead_letter",
          attempts: job.attempts + 1,
          failure_code: "STALL_RECOVERY_EXHAUSTED",
          failure_message_safe: "The job stalled past its attempt budget and was moved to dead_letter.",
          completed_at: new Date().toISOString(),
        }
        : {
          status: "queued",
          attempts: job.attempts + 1,
          started_at: null,
          available_at: new Date().toISOString(),
          failure_code: "STALLED_RECOVERED",
          failure_message_safe: "The job stalled and was automatically requeued.",
        })
      .eq("id", job.id)
      .eq("status", "processing"); // guards against a race with the original worker finishing.

    if (error) {
      console.error("email-intake-recovery: job update failed", { job_id: job.id, error: error.message });
      continue;
    }
    if (exhausted) deadLettered += 1;
    else recovered += 1;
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
    return new Response(JSON.stringify({ recovered, deadLettered, gapEnqueued: 0 }), {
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

  console.log("email-intake-recovery: pass complete", { recovered, deadLettered, gapEnqueued });
  return new Response(JSON.stringify({ recovered, deadLettered, gapEnqueued }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
