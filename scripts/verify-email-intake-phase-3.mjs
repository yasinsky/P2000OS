import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

function parseEnv(source) {
  return Object.fromEntries(source
    .split(/\r?\n/)
    .filter((line) => line && !line.trimStart().startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      return [key, value];
    }));
}

async function poll(load, accept, label, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue = null;
  while (Date.now() < deadline) {
    const value = await load();
    lastValue = value;
    if (accept(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  const safeState = lastValue
    ? {
      ingestion_status: lastValue.ingestion?.status,
      ingestion_failure: lastValue.ingestion?.failure_code,
      job_status: lastValue.job?.status,
      job_attempts: lastValue.job?.attempts,
      job_failure: lastValue.job?.failure_code,
      email_status: lastValue.email?.parsing_status,
    }
    : null;
  throw new Error(`${label} did not reach the expected state within ${timeoutMs}ms: ${JSON.stringify(safeState)}`);
}

const env = parseEnv(await readFile(".env.local", "utf8"));
for (const name of [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "POSTMARK_WEBHOOK_SECRET",
  "EI_RECOVERY_SECRET",
]) {
  assert.ok(env[name], `${name} is required in .env.local`);
}

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const service = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(supabaseUrl, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const messageIds = [`phase3-${randomUUID()}`, `phase3-${randomUUID()}`];
let temporaryTokenId = null;
let verificationEvidence = null;

async function loadRun(messageId) {
  const { data: ingestion, error: ingestionError } = await service
    .from("ei_ingestions")
    .select("id,user_id,status,failure_code,raw_eml_path,postmark_payload_path,created_at")
    .eq("postmark_message_id", messageId)
    .maybeSingle();
  if (ingestionError) throw ingestionError;
  if (!ingestion) return null;
  const [{ data: jobs, error: jobsError }, { data: emails, error: emailsError }] = await Promise.all([
    service.from("ei_processing_jobs").select("id,job_type,status,attempts,max_attempts,created_at,started_at,completed_at,failure_code").eq("ingestion_id", ingestion.id),
    service.from("ei_emails").select("id,subject_raw,parsing_status,deduplication_fingerprint,duplicate_of_email_id").eq("ingestion_id", ingestion.id),
  ]);
  if (jobsError) throw jobsError;
  if (emailsError) throw emailsError;
  return {
    ingestion,
    job: jobs?.find((job) => job.job_type === "parse_forwarded_email") ?? null,
    email: emails?.[0] ?? null,
  };
}

async function invokeInbound(payload) {
  const response = await fetch(`${supabaseUrl}/functions/v1/postmark-inbound?secret=${encodeURIComponent(env.POSTMARK_WEBHOOK_SECRET)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  assert.ok(response.ok, `postmark-inbound returned ${response.status}: ${text}`);
  return JSON.parse(text);
}

async function cleanup() {
  const { data: ingestions } = await service
    .from("ei_ingestions")
    .select("id,raw_eml_path,postmark_payload_path")
    .like("postmark_message_id", "phase3-%");
  const ingestionIds = (ingestions ?? []).map((row) => row.id);
  if (ingestionIds.length) {
    const { data: emails } = await service.from("ei_emails").select("id").in("ingestion_id", ingestionIds);
    const emailIds = (emails ?? []).map((row) => row.id);
    await service.from("ei_processing_jobs").delete().in("ingestion_id", ingestionIds);
    if (emailIds.length) {
      const { data: previewArtifacts } = await service.from("ei_preview_artifacts").select("storage_path").in("email_id", emailIds);
      const previewPaths = (previewArtifacts ?? []).map((row) => row.storage_path);
      if (previewPaths.length) await service.storage.from("email-previews").remove(previewPaths);
      const { data: attachments } = await service.from("ei_attachments").select("storage_path").in("email_id", emailIds);
      const attachmentPaths = (attachments ?? []).map((row) => row.storage_path);
      if (attachmentPaths.length) await service.storage.from("attachments").remove(attachmentPaths);
      await service.from("ei_collection_emails").delete().in("email_id", emailIds);
      await service.from("ei_field_candidates").delete().in("email_id", emailIds);
      await service.from("ei_corrections").delete().in("email_id", emailIds);
      await service.from("ei_participants").delete().in("email_id", emailIds);
      await service.from("ei_annotations").delete().in("email_id", emailIds);
      await service.from("ei_attachments").delete().in("email_id", emailIds);
      await service.from("ei_emails").delete().in("id", emailIds);
    }
    await service.from("ei_ingestions").delete().in("id", ingestionIds);
    const rawPaths = (ingestions ?? []).map((row) => row.raw_eml_path).filter(Boolean);
    const artifactPaths = (ingestions ?? []).map((row) => row.postmark_payload_path).filter(Boolean);
    if (rawPaths.length) await service.storage.from("raw-emails").remove(rawPaths);
    if (artifactPaths.length) await service.storage.from("processing-artifacts").remove(artifactPaths);
  }
  if (temporaryTokenId) await service.from("ei_inbound_tokens").delete().eq("id", temporaryTokenId);
}

try {
  await cleanup();
  const { error: configureUrlError } = await service.rpc("configure_ei_processor_project_url", {
    new_project_url: supabaseUrl,
  });
  if (configureUrlError) throw configureUrlError;

  const { data: address, error: addressError } = await service
    .from("ei_verified_email_addresses")
    .select("user_id,email_raw")
    .eq("is_verified", true)
    .is("disabled_at", null)
    .limit(1)
    .maybeSingle();
  if (addressError) throw addressError;
  assert.ok(address, "A live verified forwarding address is required for the Postmark fixture drill.");

  const inboundToken = randomBytes(24).toString("hex");
  temporaryTokenId = randomUUID();
  const { error: tokenError } = await service.from("ei_inbound_tokens").insert({
    id: temporaryTokenId,
    user_id: address.user_id,
    token_hash: createHash("sha256").update(inboundToken).digest("hex"),
    token_hint: inboundToken.slice(-4),
    status: "active",
  });
  if (tokenError) throw tokenError;

  const fixture = await readFile("tests/fixtures/email-intake/multipart-mixed-attachment.eml", "utf8");
  const recipient = `capture+${inboundToken}@inbound.example.com`;
  const rawBase = fixture
    .replace(/^From:.*$/m, `From: Verified Forwarder <${address.email_raw}>`)
    .replace(/^To:.*$/m, `To: ${recipient}`);
  const payloadBase = {
    From: `Verified Forwarder <${address.email_raw}>`,
    FromFull: { Email: address.email_raw, Name: "Verified Forwarder" },
    To: recipient,
    ToFull: [{ Email: recipient, Name: "" }],
    OriginalRecipient: recipient,
    Subject: "Fwd: Phase 3 verification",
    Date: new Date().toISOString(),
    TextBody: "",
    HtmlBody: "",
    Attachments: [],
    MailboxHash: inboundToken,
  };

  const firstResponse = await invokeInbound({ ...payloadBase, MessageID: messageIds[0], RawEmail: rawBase });
  assert.equal(firstResponse.status, "accepted");
  const first = await poll(
    () => loadRun(messageIds[0]),
    (run) => run?.job?.status === "completed",
    "first immediate processor dispatch",
  );
  assert.equal(first.ingestion.status, "processed");
  assert.equal(first.email.parsing_status, "processed");
  const dispatchLatencyMs = Date.parse(first.job.started_at) - Date.parse(first.job.created_at);
  assert.ok(dispatchLatencyMs >= 0 && dispatchLatencyMs < 60_000, `processor dispatch took ${dispatchLatencyMs}ms`);

  const [{ count: participantCount }, { count: attachmentCount }, { count: candidateCount }] = await Promise.all([
    service.from("ei_participants").select("id", { count: "exact", head: true }).eq("email_id", first.email.id),
    service.from("ei_attachments").select("id", { count: "exact", head: true }).eq("email_id", first.email.id),
    service.from("ei_field_candidates").select("id", { count: "exact", head: true }).eq("email_id", first.email.id),
  ]);
  assert.ok((participantCount ?? 0) >= 3);
  assert.equal(attachmentCount, 1);
  assert.equal(candidateCount, 6);

  const duplicateResponse = await invokeInbound({
    ...payloadBase,
    MessageID: messageIds[1],
    RawEmail: rawBase.replace("MIME-Version: 1.0", "X-Phase-3-Verification: duplicate\nMIME-Version: 1.0"),
  });
  assert.equal(duplicateResponse.status, "accepted");
  const duplicate = await poll(
    () => loadRun(messageIds[1]),
    (run) => run?.job?.status === "completed",
    "duplicate processor dispatch",
  );
  assert.equal(duplicate.ingestion.status, "duplicate");
  assert.equal(duplicate.email.duplicate_of_email_id, first.email.id);
  assert.equal(duplicate.email.deduplication_fingerprint, first.email.deduplication_fingerprint);

  const correctedSubject = "Correction preserved during live re-run";
  const { error: correctionError } = await service.from("ei_corrections").insert({
    id: randomUUID(),
    email_id: first.email.id,
    user_id: address.user_id,
    field_name: "subject",
    old_value_json: first.email.subject_raw,
    new_value_json: correctedSubject,
    reason: "Phase 3 verification drill",
  });
  if (correctionError) throw correctionError;
  const { error: candidateError } = await service.from("ei_field_candidates").insert({
    id: randomUUID(),
    email_id: first.email.id,
    field_name: "subject",
    candidate_value_json: correctedSubject,
    confidence: 1,
    source: "manual",
    is_selected: true,
  });
  if (candidateError) throw candidateError;
  const { error: correctedEmailError } = await service.from("ei_emails").update({
    subject_raw: correctedSubject,
    subject_normalized: correctedSubject.toLowerCase(),
  }).eq("id", first.email.id);
  if (correctedEmailError) throw correctedEmailError;

  // Suppress dispatch for this one controlled transition with a temporary job
  // type, then restore it without another status transition. Two explicit
  // claims race; exactly one must win atomically.
  const { error: queueError } = await service.from("ei_processing_jobs").update({
    status: "queued",
    job_type: "parse_forwarded_email_atomic_test",
    available_at: new Date().toISOString(),
    started_at: null,
    completed_at: null,
    max_attempts: 5,
  }).eq("id", first.job.id);
  if (queueError) throw queueError;
  const { error: availableError } = await service.from("ei_processing_jobs").update({
    job_type: "parse_forwarded_email",
    available_at: new Date().toISOString(),
  }).eq("id", first.job.id);
  if (availableError) throw availableError;
  const claims = await Promise.all([
    service.rpc("claim_ei_processing_job", { target_job_id: first.job.id }),
    service.rpc("claim_ei_processing_job", { target_job_id: first.job.id }),
  ]);
  claims.forEach((result) => { if (result.error) throw result.error; });
  assert.deepEqual(claims.map((result) => result.data?.length ?? 0).sort(), [0, 1]);

  const stalledAt = new Date(Date.now() - 20 * 60_000).toISOString();
  const { error: stallError } = await service.from("ei_processing_jobs").update({ started_at: stalledAt }).eq("id", first.job.id);
  if (stallError) throw stallError;
  const recoveryResponse = await fetch(`${supabaseUrl}/functions/v1/email-intake-recovery`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-recovery-secret": env.EI_RECOVERY_SECRET },
    body: "{}",
  });
  const recoveryBody = await recoveryResponse.json();
  assert.ok(recoveryResponse.ok, `recovery returned ${recoveryResponse.status}`);
  assert.ok(recoveryBody.recovered >= 1);

  const recovered = await poll(
    () => loadRun(messageIds[0]),
    (run) => run?.job?.status === "completed" && run.job.attempts >= 4,
    "stalled-job recovery redispatch",
  );
  assert.equal(recovered.email.subject_raw, correctedSubject);
  assert.equal(recovered.email.parsing_status, "processed");
  const { data: selectedManual } = await service.from("ei_field_candidates")
    .select("id")
    .eq("email_id", first.email.id)
    .eq("field_name", "subject")
    .eq("source", "manual")
    .eq("is_selected", true);
  const { data: selectedParserSubject } = await service.from("ei_field_candidates")
    .select("id")
    .eq("email_id", first.email.id)
    .eq("field_name", "original_subject")
    .eq("is_selected", true);
  assert.equal(selectedManual?.length, 1);
  assert.equal(selectedParserSubject?.length, 0);

  const { data: anonymousAttachments, error: anonymousAttachmentError } = await anon
    .from("ei_attachments")
    .select("id")
    .limit(1);
  assert.ifError(anonymousAttachmentError);
  assert.deepEqual(anonymousAttachments, []);

  verificationEvidence = {
    event: "email_intake_phase_3_live_verification_passed",
    immediate_dispatch_ms: dispatchLatencyMs,
    participant_count: participantCount,
    attachment_count: attachmentCount,
    candidate_count: candidateCount,
    duplicate_linked: true,
    atomic_claim_winners: 1,
    recovery_redispatched: true,
    correction_preserved: true,
    anonymous_attachment_rows: 0,
  };
} finally {
  await cleanup();
}

const { count: remainingVerificationRows, error: cleanupVerificationError } = await service
  .from("ei_ingestions")
  .select("id", { count: "exact", head: true })
  .like("postmark_message_id", "phase3-%");
assert.ifError(cleanupVerificationError);
assert.equal(remainingVerificationRows, 0);
if (temporaryTokenId) {
  const { count: remainingTokenRows, error: tokenCleanupError } = await service
    .from("ei_inbound_tokens")
    .select("id", { count: "exact", head: true })
    .eq("id", temporaryTokenId);
  assert.ifError(tokenCleanupError);
  assert.equal(remainingTokenRows, 0);
}
console.log(JSON.stringify({ ...verificationEvidence, temporary_rows_remaining: 0 }));
