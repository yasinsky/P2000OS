import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { DomUtils, parseDocument } from "htmlparser2";

const GENERATION_VERSION = "safe-preview-v1";
const WIDTH = 1200;
const HEIGHT = 1600;
const HTML_LIMIT = 2 * 1024 * 1024;
const PNG_LIMIT = 8 * 1024 * 1024;
const ALLOWED_EMAIL_TAGS = new Set([
  "p", "br", "div", "span", "strong", "em", "b", "i", "u", "s",
  "blockquote", "pre", "code", "ul", "ol", "li", "h1", "h2", "h3",
  "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
]);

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

async function poll(load, accept, label, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await load();
    if (accept(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last)}`);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function previewSourceChecksum(source) {
  const framed = [
    ["generation_version", GENERATION_VERSION, Buffer.byteLength(GENERATION_VERSION)],
    ...[
      ["source_checksum", source.sourceChecksum],
      ["sender_name", source.senderName],
      ["sender_address", source.senderAddress],
      ["subject", source.subject],
      ["sent_at", source.sentAt],
      ["body_text", source.bodyText],
    ].map(([name, value]) => [name, value, value === null ? 0 : Buffer.byteLength(value)]),
  ];
  return sha256(Buffer.from(`${JSON.stringify(framed)}\n`));
}

function pngDimensions(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(bytes.subarray(12, 16).toString("ascii"), "IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function assertStoredHtmlPolicy(html) {
  const document = parseDocument(html, { lowerCaseAttributeNames: true, lowerCaseTags: true });
  const elements = DomUtils.findAll(() => true, document.children);
  const styles = elements.filter((element) => element.name === "style");
  assert.equal(styles.length, 1);
  const csp = elements.find((element) => element.name === "meta" && element.attribs["http-equiv"]?.toLowerCase() === "content-security-policy")?.attribs.content ?? "";
  for (const directive of [
    "default-src 'none'", "script-src 'none'", "img-src 'none'", "media-src 'none'",
    "font-src 'none'", "connect-src 'none'", "object-src 'none'", "frame-src 'none'",
    "form-action 'none'", "base-uri 'none'", "style-src 'sha256-",
  ]) assert.ok(csp.includes(directive), `missing CSP directive: ${directive}`);
  for (const element of elements) {
    if (["html", "head", "meta", "title", "style", "body"].includes(element.name)) continue;
    assert.ok(ALLOWED_EMAIL_TAGS.has(element.name), `forbidden element: ${element.name}`);
    for (const name of Object.keys(element.attribs)) {
      assert.ok(name === "dir" || ((element.name === "td" || element.name === "th") && (name === "colspan" || name === "rowspan")), `forbidden attribute: ${name}`);
    }
  }
}

const requiredEnvironment = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "POSTMARK_WEBHOOK_SECRET",
  "EI_RECOVERY_SECRET",
  "EMAIL_PREVIEW_RENDERER_URL",
  "EI_PREVIEW_RENDERER_SECRET",
];
const env = parseEnv(await readFile(".env.local", "utf8"));
for (const name of requiredEnvironment) {
  if (process.env[name]) env[name] = process.env[name];
  assert.ok(env[name], `${name} is required in .env.local or the process environment`);
}

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const service = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(supabaseUrl, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const runId = randomUUID();
const marker = `phase4-${runId}`;
const ownerEmail = `${marker}@example.com`;
const secondEmail = `${marker}-second@example.com`;
const password = `P4-${randomBytes(24).toString("base64url")}!`;
const secondPassword = `P4-${randomBytes(24).toString("base64url")}!`;
const messageId = marker;
const createdUserIds = [];
let ownerClient;
let secondClient;
let tokenId = null;
let ingestionId = null;
let emailId = null;
const objectPaths = new Set();
let evidence = null;

async function loadRun() {
  const { data: ingestion } = await service.from("ei_ingestions")
    .select("id,user_id,status,failure_code,raw_eml_path,postmark_payload_path,source_checksum")
    .eq("postmark_message_id", messageId)
    .maybeSingle();
  if (!ingestion) return null;
  const { data: email } = await service.from("ei_emails")
    .select("id,user_id,parsing_status")
    .eq("ingestion_id", ingestion.id)
    .maybeSingle();
  const { data: jobs } = await service.from("ei_processing_jobs")
    .select("id,job_type,status,attempts,started_at,completed_at,failure_code,preview_generation_version,preview_source_checksum")
    .eq("ingestion_id", ingestion.id)
    .order("created_at", { ascending: true });
  const { data: generations } = email
    ? await service.from("ei_preview_generations")
      .select("id,status,generation_version,source_content_checksum,renderer_version,width_px,height_px,failure_code")
      .eq("email_id", email.id)
      .order("created_at", { ascending: false })
    : { data: [] };
  return { ingestion, email, jobs: jobs ?? [], generation: generations?.[0] ?? null };
}

async function cleanup() {
  if (emailId) {
    const { data: artifacts } = await service.from("ei_preview_artifacts").select("storage_path").eq("email_id", emailId);
    for (const artifact of artifacts ?? []) objectPaths.add(artifact.storage_path);
    const { data: attachments } = await service.from("ei_attachments").select("storage_path").eq("email_id", emailId);
    if (attachments?.length) await service.storage.from("attachments").remove(attachments.map((row) => row.storage_path));
    await service.from("ei_processing_jobs").delete().eq("email_id", emailId);
    await service.from("ei_preview_artifacts").delete().eq("email_id", emailId);
    await service.from("ei_preview_generations").delete().eq("email_id", emailId);
    await service.from("ei_collection_emails").delete().eq("email_id", emailId);
    await service.from("ei_field_candidates").delete().eq("email_id", emailId);
    await service.from("ei_corrections").delete().eq("email_id", emailId);
    await service.from("ei_annotations").delete().eq("email_id", emailId);
    await service.from("ei_participants").delete().eq("email_id", emailId);
    await service.from("ei_attachments").delete().eq("email_id", emailId);
    await service.from("ei_emails").delete().eq("id", emailId);
  }
  if (objectPaths.size) await service.storage.from("email-previews").remove([...objectPaths]);
  if (ingestionId) {
    const { data: ingestion } = await service.from("ei_ingestions").select("raw_eml_path,postmark_payload_path").eq("id", ingestionId).maybeSingle();
    if (ingestion?.raw_eml_path) await service.storage.from("raw-emails").remove([ingestion.raw_eml_path]);
    if (ingestion?.postmark_payload_path) await service.storage.from("processing-artifacts").remove([ingestion.postmark_payload_path]);
    await service.from("ei_processing_jobs").delete().eq("ingestion_id", ingestionId);
    await service.from("ei_ingestions").delete().eq("id", ingestionId);
  }
  if (tokenId) await service.from("ei_inbound_tokens").delete().eq("id", tokenId);
  await service.from("ei_verified_email_addresses").delete().in("email_normalized", [ownerEmail, secondEmail]);
  for (const userId of createdUserIds) await service.auth.admin.deleteUser(userId);
}

try {
  await cleanup();
  const ownerUser = await service.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true });
  const secondUser = await service.auth.admin.createUser({ email: secondEmail, password: secondPassword, email_confirm: true });
  assert.ifError(ownerUser.error);
  assert.ifError(secondUser.error);
  createdUserIds.push(ownerUser.data.user.id, secondUser.data.user.id);
  const ownerId = ownerUser.data.user.id;
  const { error: ownerAddressError } = await service.from("ei_verified_email_addresses").insert({
    id: randomUUID(), user_id: ownerId, email_raw: ownerEmail, email_normalized: ownerEmail,
    is_verified: true, verified_at: new Date().toISOString(),
  });
  assert.ifError(ownerAddressError);
  const inboundToken = randomBytes(24).toString("hex");
  tokenId = randomUUID();
  const { error: tokenError } = await service.from("ei_inbound_tokens").insert({
    id: tokenId,
    user_id: ownerId,
    token_hash: sha256(Buffer.from(inboundToken)),
    token_hint: inboundToken.slice(-4),
    status: "active",
  });
  assert.ifError(tokenError);

  const fixture = await readFile("tests/fixtures/email-intake/plain-text.eml", "utf8");
  const recipient = `capture+${inboundToken}@inbound.example.com`;
  const rawEmail = fixture
    .replace(/^From:.*$/m, `From: Phase 4 Owner <${ownerEmail}>`)
    .replace(/^To:.*$/m, `To: ${recipient}`)
    .replace("We need a quarterly commitment option.", "We need a quarterly commitment option.\nhttps://phase4-canary.invalid/tracker.png");
  const response = await fetch(`${supabaseUrl}/functions/v1/postmark-inbound?secret=${encodeURIComponent(env.POSTMARK_WEBHOOK_SECRET)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      From: `Phase 4 Owner <${ownerEmail}>`,
      FromFull: { Email: ownerEmail, Name: "Phase 4 Owner" },
      To: recipient,
      ToFull: [{ Email: recipient, Name: "" }],
      OriginalRecipient: recipient,
      Subject: "Fwd: Phase 4 verification",
      Date: new Date().toISOString(),
      MessageID: messageId,
      TextBody: "",
      HtmlBody: "",
      RawEmail: rawEmail,
      Attachments: [],
      MailboxHash: inboundToken,
    }),
  });
  assert.ok(response.ok, `postmark-inbound returned ${response.status}: ${await response.text()}`);

  const completed = await poll(
    loadRun,
    (run) => run?.jobs.some((job) => job.job_type === "generate_email_preview" && job.status === "completed")
      && run?.generation?.status === "completed",
    "preview generation",
  );
  ingestionId = completed.ingestion.id;
  emailId = completed.email.id;
  assert.equal(completed.email.parsing_status, "processed");
  assert.equal(completed.generation.generation_version, GENERATION_VERSION);
  assert.equal(completed.generation.width_px, WIDTH);
  assert.equal(completed.generation.height_px, HEIGHT);
  assert.ok(completed.generation.renderer_version);

  const previewJob = completed.jobs.find((job) => job.job_type === "generate_email_preview");
  const dispatchMs = Date.parse(previewJob.started_at) - Date.parse(completed.jobs.find((job) => job.job_type === "parse_forwarded_email").completed_at);
  assert.ok(dispatchMs >= 0 && dispatchMs < 60_000, `preview dispatch took ${dispatchMs}ms`);

  const { data: artifacts, error: artifactError } = await service.from("ei_preview_artifacts")
    .select("artifact_type,content_type,storage_path,checksum,byte_size,width_px,height_px")
    .eq("preview_generation_id", completed.generation.id)
    .order("artifact_type");
  assert.ifError(artifactError);
  assert.equal(artifacts.length, 2);
  const downloaded = new Map();
  for (const artifact of artifacts) {
    objectPaths.add(artifact.storage_path);
    const { data, error } = await service.storage.from("email-previews").download(artifact.storage_path);
    assert.ifError(error);
    const bytes = Buffer.from(await data.arrayBuffer());
    assert.equal(bytes.byteLength, Number(artifact.byte_size));
    assert.equal(sha256(bytes), artifact.checksum);
    downloaded.set(artifact.artifact_type, bytes);
  }
  const htmlArtifact = artifacts.find((artifact) => artifact.artifact_type === "sanitized_html");
  const pngArtifact = artifacts.find((artifact) => artifact.artifact_type === "record_png");
  assert.ok(Number(htmlArtifact.byte_size) <= HTML_LIMIT);
  assert.equal(htmlArtifact.content_type, "text/html; charset=utf-8");
  assertStoredHtmlPolicy(downloaded.get("sanitized_html").toString("utf8"));
  assert.ok(Number(pngArtifact.byte_size) <= PNG_LIMIT);
  assert.equal(pngArtifact.content_type, "image/png");
  assert.deepEqual(pngDimensions(downloaded.get("record_png")), { width: WIDTH, height: HEIGHT });

  ownerClient = createClient(supabaseUrl, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  secondClient = createClient(supabaseUrl, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  assert.ifError((await ownerClient.auth.signInWithPassword({ email: ownerEmail, password })).error);
  assert.ifError((await secondClient.auth.signInWithPassword({ email: secondEmail, password: secondPassword })).error);
  const { data: ownerGenerations, error: ownerGenerationError } = await ownerClient.from("ei_preview_generations").select("id").eq("id", completed.generation.id);
  assert.ifError(ownerGenerationError);
  assert.equal(ownerGenerations.length, 1);
  const { data: secondGenerations, error: secondGenerationError } = await secondClient.from("ei_preview_generations").select("id").eq("id", completed.generation.id);
  assert.ifError(secondGenerationError);
  assert.deepEqual(secondGenerations, []);
  const { data: anonymousGenerations, error: anonymousGenerationError } = await anon.from("ei_preview_generations").select("id").eq("id", completed.generation.id);
  assert.ok(anonymousGenerationError);
  assert.equal(anonymousGenerations, null);
  const { data: ownerArtifacts, error: ownerArtifactError } = await ownerClient.from("ei_preview_artifacts").select("id").eq("preview_generation_id", completed.generation.id);
  assert.ifError(ownerArtifactError);
  assert.equal(ownerArtifacts.length, 2);
  const { data: secondArtifacts, error: secondArtifactError } = await secondClient.from("ei_preview_artifacts").select("id").eq("preview_generation_id", completed.generation.id);
  assert.ifError(secondArtifactError);
  assert.deepEqual(secondArtifacts, []);
  const { data: anonymousArtifacts, error: anonymousArtifactError } = await anon.from("ei_preview_artifacts").select("id").eq("preview_generation_id", completed.generation.id);
  assert.ok(anonymousArtifactError);
  assert.equal(anonymousArtifacts, null);

  for (const artifact of artifacts) {
    const ownerSigned = await ownerClient.storage.from("email-previews").createSignedUrl(artifact.storage_path, 60);
    assert.ifError(ownerSigned.error);
    const signedResponse = await fetch(ownerSigned.data.signedUrl);
    assert.equal(signedResponse.status, 200);
    assert.equal((await signedResponse.arrayBuffer()).byteLength, Number(artifact.byte_size));
    const secondSigned = await secondClient.storage.from("email-previews").createSignedUrl(artifact.storage_path, 60);
    assert.ok(secondSigned.error);
  }
  const shortLink = await ownerClient.storage.from("email-previews").createSignedUrl(htmlArtifact.storage_path, 1);
  assert.ifError(shortLink.error);
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  assert.notEqual((await fetch(shortLink.data.signedUrl)).status, 200);

  const { data: anonObject, error: anonObjectError } = await anon.storage.from("email-previews").download(htmlArtifact.storage_path);
  assert.ok(anonObjectError);
  assert.equal(anonObject, null);
  const { data: secondObject, error: secondObjectError } = await secondClient.storage.from("email-previews").download(htmlArtifact.storage_path);
  assert.ok(secondObjectError);
  assert.equal(secondObject, null);

  // A changed canonical source must create a new immutable generation instead
  // of colliding with or overwriting the completed artifact pair.
  const changedSubject = `Phase 4 source change ${runId}`;
  const { error: sourceChangeError } = await service.from("ei_emails").update({
    subject_raw: changedSubject,
    subject_normalized: changedSubject.toLowerCase(),
  }).eq("id", emailId);
  assert.ifError(sourceChangeError);
  const { data: changedEmail, error: changedEmailError } = await service.from("ei_emails")
    .select("original_sender_name,original_sender_email_raw,subject_raw,sent_at,body_text")
    .eq("id", emailId)
    .single();
  assert.ifError(changedEmailError);
  const changedSourceChecksum = previewSourceChecksum({
    sourceChecksum: completed.ingestion.source_checksum,
    senderName: changedEmail.original_sender_name,
    senderAddress: changedEmail.original_sender_email_raw,
    subject: changedEmail.subject_raw,
    sentAt: changedEmail.sent_at,
    bodyText: changedEmail.body_text,
  });
  assert.notEqual(changedSourceChecksum, completed.generation.source_content_checksum);
  const { data: changedJobId, error: changedEnqueueError } = await service.rpc("enqueue_ei_preview_job", {
    target_email_id: emailId,
    target_source_checksum: changedSourceChecksum,
    allow_failed_retry: false,
  });
  assert.ifError(changedEnqueueError);
  assert.ok(changedJobId);
  let lastRetryDispatchAt = 0;
  const changedGeneration = await poll(
    async () => {
      if (Date.now() - lastRetryDispatchAt >= 5_000) {
        const recoveryResponse = await fetch(`${supabaseUrl}/functions/v1/email-intake-recovery`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-recovery-secret": env.EI_RECOVERY_SECRET },
          body: "{}",
        });
        assert.ok(recoveryResponse.ok, `preview retry recovery returned ${recoveryResponse.status}`);
        lastRetryDispatchAt = Date.now();
      }
      const { data } = await service.from("ei_preview_generations")
        .select("id,status")
        .eq("email_id", emailId)
        .eq("source_content_checksum", changedSourceChecksum)
        .maybeSingle();
      return data;
    },
    (generation) => generation?.status === "completed",
    "changed-source preview generation",
    150_000,
  );
  assert.notEqual(changedGeneration.id, completed.generation.id);
  const { count: changedArtifactCount, error: changedArtifactError } = await service.from("ei_preview_artifacts")
    .select("id", { count: "exact", head: true })
    .eq("preview_generation_id", changedGeneration.id);
  assert.ifError(changedArtifactError);
  assert.equal(changedArtifactCount, 2);

  // Direct renderer canary: the renderer accepts no URL navigation, intercepts
  // the deliberate remote resource, and reports zero allowed network requests.
  const canaryHtml = '<!doctype html><html><body><img src="https://phase4-canary.invalid/tracker.png">Canary</body></html>';
  let rendererResponse;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    rendererResponse = await fetch(env.EMAIL_PREVIEW_RENDERER_URL, {
      method: "POST",
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-renderer-secret": env.EI_PREVIEW_RENDERER_SECRET,
        "x-generation-version": GENERATION_VERSION,
        "x-html-sha256": sha256(Buffer.from(canaryHtml)),
        "x-preview-width": String(WIDTH),
        "x-preview-height": String(HEIGHT),
      },
      body: canaryHtml,
    });
    if (rendererResponse.status === 200 || ![429, 503].includes(rendererResponse.status)) break;
    await rendererResponse.arrayBuffer();
    await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
  }
  assert.equal(rendererResponse.status, 200);
  assert.equal(rendererResponse.headers.get("x-renderer-network-requests-allowed"), "0");
  assert.ok(Number(rendererResponse.headers.get("x-renderer-blocked-requests")) >= 1);
  const unauthorizedRenderer = await fetch(env.EMAIL_PREVIEW_RENDERER_URL, { method: "POST", body: canaryHtml });
  assert.equal(unauthorizedRenderer.status, 401);

  // Atomic claim: recycle this run's completed preview job through a
  // non-dispatched temporary type, then convert it without a status transition
  // before racing the service-role-only claim RPC.
  const atomicJobId = previewJob.id;
  const { error: atomicResetError } = await service.from("ei_processing_jobs").update({
    job_type: "generate_email_preview_atomic_test",
    status: "queued",
    attempts: 0,
    max_attempts: 5,
    available_at: new Date().toISOString(),
    started_at: null,
    completed_at: null,
    preview_generation_version: null,
    preview_source_checksum: null,
  }).eq("id", atomicJobId);
  assert.ifError(atomicResetError);
  const { error: atomicPrepareError } = await service.from("ei_processing_jobs").update({
    job_type: "generate_email_preview",
    preview_generation_version: GENERATION_VERSION,
    preview_source_checksum: completed.generation.source_content_checksum,
  }).eq("id", atomicJobId);
  assert.ifError(atomicPrepareError);
  const claims = await Promise.all([
    service.rpc("claim_ei_preview_job", { target_job_id: atomicJobId }),
    service.rpc("claim_ei_preview_job", { target_job_id: atomicJobId }),
  ]);
  claims.forEach((claim) => assert.ifError(claim.error));
  assert.deepEqual(claims.map((claim) => claim.data?.length ?? 0).sort(), [0, 1]);
  await service.from("ei_processing_jobs").delete().eq("id", atomicJobId);

  const recoveryJobId = randomUUID();
  const { error: recoveryInsertError } = await service.from("ei_processing_jobs").insert({
    id: recoveryJobId,
    user_id: ownerId,
    email_id: emailId,
    ingestion_id: ingestionId,
    job_type: "generate_email_preview_stall_test",
    status: "queued",
    attempts: 0,
    max_attempts: 5,
    available_at: new Date().toISOString(),
  });
  assert.ifError(recoveryInsertError);
  const { error: recoveryPrepareError } = await service.from("ei_processing_jobs").update({
    job_type: "generate_email_preview",
    status: "processing",
    started_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    preview_generation_version: GENERATION_VERSION,
    preview_source_checksum: changedSourceChecksum,
  }).eq("id", recoveryJobId);
  assert.ifError(recoveryPrepareError);
  const recoveryResponse = await fetch(`${supabaseUrl}/functions/v1/email-intake-recovery`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-recovery-secret": env.EI_RECOVERY_SECRET },
    body: "{}",
  });
  assert.ok(recoveryResponse.ok);
  const recovered = await poll(
    async () => (await service.from("ei_processing_jobs").select("status,attempts,failure_code").eq("id", recoveryJobId).maybeSingle()).data,
    (job) => job?.status === "completed",
    "stalled preview recovery",
  );
  assert.ok(recovered.attempts >= 2);
  const { data: unchangedEmail } = await service.from("ei_emails").select("parsing_status").eq("id", emailId).single();
  assert.equal(unchangedEmail.parsing_status, "processed");

  evidence = {
    event: "email_intake_phase_4_live_verification_passed",
    preview_dispatch_ms: dispatchMs,
    generation_version: completed.generation.generation_version,
    renderer_version: completed.generation.renderer_version,
    html_bytes: Number(htmlArtifact.byte_size),
    png_bytes: Number(pngArtifact.byte_size),
    png_dimensions: `${WIDTH}x${HEIGHT}`,
    paired_artifacts: artifacts.length,
    atomic_claim_winners: 1,
    stalled_job_recovered: true,
    parsing_status_preserved: true,
    renderer_network_requests_allowed: 0,
    owner_signed_links: 2,
    anonymous_and_second_tenant_denied: true,
    expired_link_denied: true,
    source_change_created_new_generation: true,
  };
} finally {
  await cleanup();
}

const { count: remaining, error: remainingError } = await service.from("ei_ingestions")
  .select("id", { count: "exact", head: true })
  .eq("postmark_message_id", messageId);
assert.ifError(remainingError);
assert.equal(remaining, 0);
console.log(JSON.stringify({ ...evidence, temporary_rows_remaining: 0 }));
