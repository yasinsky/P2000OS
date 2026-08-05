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
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      return [key, value];
    }));
}

function sessionCookie(supabaseUrl, session) {
  const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
  const key = `sb-${projectRef}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  const chunks = [];
  for (let offset = 0; offset < value.length; offset += 3180) chunks.push(value.slice(offset, offset + 3180));
  return chunks.length === 1
    ? `${key}=${chunks[0]}`
    : chunks.map((chunk, index) => `${key}.${index}=${chunk}`).join("; ");
}

async function api(baseUrl, cookie, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.ok(response.ok, `${path} returned ${response.status}: ${JSON.stringify(result)}`);
  return result;
}

const localEnv = parseEnv(await readFile(".env.local", "utf8"));
for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "PMM_OS_URL"]) {
  if (process.env[name]) localEnv[name] = process.env[name];
  assert.ok(localEnv[name], `${name} is required in .env.local or the process environment`);
}
const supabaseUrl = localEnv.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const appUrl = localEnv.PMM_OS_URL.replace(/\/$/, "");
const service = createClient(supabaseUrl, localEnv.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const runId = randomUUID();
const ownerEmail = `phase-b-${runId}@example.com`;
const secondEmail = `phase-b-${runId}-second@example.com`;
const password = `PB-${randomBytes(24).toString("base64url")}!`;
const ownerId = randomUUID();
const secondId = randomUUID();
const ingestionId = randomUUID();
const emailId = randomUUID();
const bodyText = "Customer requests a campaign review before the Friday launch. Finance leaders are the target persona.";
let createdOwnerId = null;
let createdSecondId = null;

async function cleanup() {
  await service.from("ei_email_chat_messages").delete().eq("email_id", emailId);
  await service.from("ei_email_analyses").delete().eq("email_id", emailId);
  await service.from("ei_email_body_comments").delete().eq("email_id", emailId);
  await service.from("ei_processing_jobs").delete().eq("email_id", emailId);
  await service.from("ei_collection_emails").delete().eq("email_id", emailId);
  await service.from("ei_field_candidates").delete().eq("email_id", emailId);
  await service.from("ei_corrections").delete().eq("email_id", emailId);
  await service.from("ei_annotations").delete().eq("email_id", emailId);
  await service.from("ei_participants").delete().eq("email_id", emailId);
  await service.from("ei_attachments").delete().eq("email_id", emailId);
  await service.from("ei_emails").delete().eq("id", emailId);
  await service.from("ei_ingestions").delete().eq("id", ingestionId);
  if (createdOwnerId) await service.auth.admin.deleteUser(createdOwnerId);
  if (createdSecondId) await service.auth.admin.deleteUser(createdSecondId);
}

let evidence;
try {
  await cleanup();
  const ownerUser = await service.auth.admin.createUser({ id: ownerId, email: ownerEmail, password, email_confirm: true });
  const secondUser = await service.auth.admin.createUser({ id: secondId, email: secondEmail, password, email_confirm: true });
  assert.ifError(ownerUser.error);
  assert.ifError(secondUser.error);
  createdOwnerId = ownerUser.data.user.id;
  createdSecondId = secondUser.data.user.id;

  const now = new Date().toISOString();
  const sourceChecksum = createHash("sha256").update(`${runId}:source`).digest("hex");
  const bodyHash = createHash("sha256").update(bodyText).digest("hex");
  assert.ifError((await service.from("ei_ingestions").insert({
    id: ingestionId,
    user_id: createdOwnerId,
    source_type: "manual_forward",
    inbound_recipient: "phase-b@inbound.example.com",
    forwarding_sender_raw: ownerEmail,
    forwarding_sender_normalized: ownerEmail,
    source_checksum: sourceChecksum,
    source_bytes: Buffer.byteLength(bodyText),
    received_at: now,
    status: "processed",
  })).error);
  assert.ifError((await service.from("ei_emails").insert({
    id: emailId,
    user_id: createdOwnerId,
    ingestion_id: ingestionId,
    original_message_id: `phase-b-${runId}`,
    subject_raw: "Phase B campaign review",
    subject_normalized: "phase b campaign review",
    sent_at: now,
    received_at: now,
    original_sender_name: "Phase B Customer",
    original_sender_email_raw: "customer@example.com",
    original_sender_email_normalized: "customer@example.com",
    body_text: bodyText,
    body_content_hash: bodyHash,
    deduplication_fingerprint: createHash("sha256").update(`${runId}:fingerprint`).digest("hex"),
    parsing_status: "processed",
    overall_confidence: 1,
    has_attachments: false,
  })).error);

  const owner = createClient(supabaseUrl, localEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const second = createClient(supabaseUrl, localEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const ownerSignIn = await owner.auth.signInWithPassword({ email: ownerEmail, password });
  const secondSignIn = await second.auth.signInWithPassword({ email: secondEmail, password });
  assert.ifError(ownerSignIn.error);
  assert.ifError(secondSignIn.error);
  const cookie = sessionCookie(supabaseUrl, ownerSignIn.data.session);

  const quote = "campaign review before the Friday launch";
  const startOffset = bodyText.indexOf(quote);
  await api(appUrl, cookie, `/api/v1/email-intake/emails/${emailId}/comments`, {
    quotedText: quote,
    startOffset,
    endOffset: startOffset + quote.length,
    commentText: "Confirm campaign owner and launch readiness.",
  });
  await api(appUrl, cookie, `/api/v1/email-intake/emails/${emailId}/notes`, {
    noteText: "Relates to the finance-leader persona and launch campaign.",
  });
  const firstAnalysisResponse = await api(appUrl, cookie, `/api/v1/email-intake/emails/${emailId}/analysis`, {});
  const secondAnalysisResponse = await api(appUrl, cookie, `/api/v1/email-intake/emails/${emailId}/analysis`, {});
  assert.equal(firstAnalysisResponse.status, "completed", firstAnalysisResponse.unresolvedReason);
  assert.equal(secondAnalysisResponse.status, "completed", secondAnalysisResponse.unresolvedReason);

  const { data: analyses, error: analysisError } = await owner.from("ei_email_analyses")
    .select("id,version,status,output,supersedes_id")
    .eq("email_id", emailId)
    .order("version");
  assert.ifError(analysisError);
  assert.equal(analyses.length, 2);
  assert.deepEqual(analyses.map((row) => row.version), [1, 2]);
  assert.equal(analyses[1].supersedes_id, analyses[0].id);
  for (const analysis of analyses) {
    assert.equal(analysis.status, "completed", `analysis ${analysis.version} was not completed`);
    const sources = {
      body: bodyText,
      note: "Relates to the finance-leader persona and launch campaign.",
      comment: `${quote}\nConfirm campaign owner and launch readiness.`,
    };
    for (const fact of analysis.output.keyFacts) assert.ok(sources[fact.source].includes(fact.quote));
    for (const step of analysis.output.nextSteps) {
      if (step.basis) assert.ok(Object.values(sources).some((source) => source.includes(step.basis)));
    }
  }

  const { data: secondAnalyses, error: secondAnalysisError } = await second.from("ei_email_analyses").select("id").eq("email_id", emailId);
  assert.ifError(secondAnalysisError);
  assert.deepEqual(secondAnalyses, []);
  const crossTenantWrite = await second.from("ei_email_body_comments").insert({
    email_id: emailId,
    user_id: createdSecondId,
    quoted_text: quote,
    comment_text: "Must be denied",
  });
  assert.ok(crossTenantWrite.error);

  evidence = {
    event: "email_intake_phase_b_live_verification_passed",
    analysis_versions: analyses.length,
    grounded_citations: true,
    supersedes_chain: true,
    second_tenant_select_denied: true,
    second_tenant_write_denied: true,
  };
} finally {
  await cleanup();
}

const { count: remainingIngestions, error: remainingIngestionsError } = await service.from("ei_ingestions")
  .select("id", { count: "exact", head: true })
  .eq("id", ingestionId);
const { count: remainingEmails, error: remainingEmailsError } = await service.from("ei_emails")
  .select("id", { count: "exact", head: true })
  .eq("id", emailId);
assert.ifError(remainingIngestionsError);
assert.ifError(remainingEmailsError);
assert.equal(remainingIngestions, 0);
assert.equal(remainingEmails, 0);
console.log(JSON.stringify({ ...evidence, temporary_rows_remaining: 0 }));
