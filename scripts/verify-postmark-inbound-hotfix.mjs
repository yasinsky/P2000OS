import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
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

async function poll(load, accept, label, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastValue = null;
  while (Date.now() < deadline) {
    lastValue = await load();
    if (accept(lastValue)) return lastValue;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`${label} timed out: ${JSON.stringify(lastValue)}`);
}

const env = parseEnv(await readFile(".env.local", "utf8"));
for (const name of [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "POSTMARK_WEBHOOK_SECRET",
]) assert.ok(env[name], `${name} is required in .env.local`);

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const service = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const marker = randomBytes(8).toString("hex");
const messageIds = new Map();
const createdAddressIds = [];
let testUserId = null;

function messageIdFor(name) {
  const id = `ei-hotfix-${name}-${randomUUID()}`;
  messageIds.set(name, id);
  return id;
}

function rawMime({
  sender,
  recipient,
  caseName,
  withAttachmentPolicy = false,
  omitOriginalSentAt = false,
}) {
  const boundary = `ei-hotfix-${marker}-${caseName}`;
  const originalSubject = `Hotfix policy ${caseName} ${marker}`;
  const forwardedText = [
    `Policy matrix case: ${caseName}`,
    "",
    "---------- Forwarded message ---------",
    "From: Original Buyer <buyer@example.com>",
    ...(omitOriginalSentAt ? [] : ["Date: Tue, 4 Aug 2026 18:00:00 +0000"]),
    `Subject: ${originalSubject}`,
    "To: Sales <sales@example.com>",
    "Cc: Legal <legal@example.com>",
    "",
    `Unique body for ${caseName} ${marker}.`,
  ].join("\r\n");
  const parts = [
    `From: Hotfix Forwarder <${sender}>`,
    `To: ${recipient}`,
    `Subject: Fwd: ${originalSubject}`,
    `Message-ID: <${caseName}-${marker}@example.com>`,
    "Date: Tue, 4 Aug 2026 20:00:00 +0000",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary=\"${boundary}\"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    forwardedText,
  ];
  if (withAttachmentPolicy) {
    parts.push(
      `--${boundary}`,
      "Content-Type: text/plain; name=accepted.txt",
      "Content-Disposition: attachment; filename=accepted.txt",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(`accepted attachment ${marker}\n`).toString("base64"),
      `--${boundary}`,
      "Content-Type: application/zip; name=rejected.zip",
      "Content-Disposition: attachment; filename=rejected.zip",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]).toString("base64"),
    );
  }
  parts.push(`--${boundary}--`, "");
  return parts.join("\r\n");
}

async function invokeInbound({
  caseName,
  sender,
  recipient,
  withAttachmentPolicy = false,
  omitOriginalSentAt = false,
}) {
  const messageId = messageIdFor(caseName);
  const rawEmail = rawMime({
    sender,
    recipient,
    caseName,
    withAttachmentPolicy,
    omitOriginalSentAt,
  });
  const response = await fetch(
    `${supabaseUrl}/functions/v1/postmark-inbound?secret=${encodeURIComponent(env.POSTMARK_WEBHOOK_SECRET)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        MessageID: messageId,
        From: `Hotfix Forwarder <${sender}>`,
        FromFull: { Email: sender, Name: "Hotfix Forwarder" },
        To: recipient,
        ToFull: [{ Email: recipient, Name: "" }],
        OriginalRecipient: recipient,
        Subject: `Fwd: Hotfix policy ${caseName} ${marker}`,
        Date: new Date().toISOString(),
        TextBody: "",
        HtmlBody: "",
        Attachments: [],
        RawEmail: rawEmail,
      }),
    },
  );
  const text = await response.text();
  assert.equal(response.status, 200, `${caseName} returned HTTP ${response.status}: ${text}`);
  return { messageId, body: JSON.parse(text) };
}

async function loadCase(messageId) {
  const { data: ingestion, error: ingestionError } = await service
    .from("ei_ingestions")
    .select("id,user_id,inbound_recipient,forwarding_sender_normalized,status,quarantine_reason,source_checksum,source_bytes,raw_eml_path,postmark_payload_path")
    .eq("postmark_message_id", messageId)
    .maybeSingle();
  if (ingestionError) throw ingestionError;
  if (!ingestion) return null;
  const [{ data: jobs, error: jobsError }, { data: emails, error: emailsError }] = await Promise.all([
    service.from("ei_processing_jobs").select("id,job_type,status,failure_code").eq("ingestion_id", ingestion.id),
    service.from("ei_emails").select("id,parsing_status").eq("ingestion_id", ingestion.id),
  ]);
  if (jobsError) throw jobsError;
  if (emailsError) throw emailsError;
  return { ingestion, jobs: jobs ?? [], email: emails?.[0] ?? null };
}

async function assertPositive(input) {
  const invocation = await invokeInbound(input);
  assert.equal(invocation.body.status, "accepted");
  assert.equal(invocation.body.ingestion_status, "preserved");
  const result = await poll(
    () => loadCase(invocation.messageId),
    (state) => {
      const parseJob = state?.jobs.find((job) => job.job_type === "parse_forwarded_email");
      if (parseJob?.status === "failed") return true;
      return parseJob?.status === "completed"
        && ["processed", "needs_review", "duplicate"].includes(state.ingestion.status)
        && state.email != null;
    },
    input.caseName,
  );
  const parseJobs = result.jobs.filter((job) => job.job_type === "parse_forwarded_email");
  assert.equal(parseJobs.length, 1, `${input.caseName} should enqueue exactly one parse job`);
  assert.equal(parseJobs[0].status, "completed", `${input.caseName} parse failed with ${parseJobs[0].failure_code}`);
  assert.ok(["processed", "needs_review", "duplicate"].includes(result.ingestion.status));
  assert.ok(result.email);
  assert.ok(result.ingestion.raw_eml_path);
  assert.ok(result.ingestion.postmark_payload_path);
  assert.match(result.ingestion.source_checksum, /^[0-9a-f]{64}$/);
  assert.ok(result.ingestion.source_bytes > 0);
  return { invocation, result };
}

async function assertQuarantined(input) {
  const invocation = await invokeInbound(input);
  assert.equal(invocation.body.status, "accepted");
  assert.equal(invocation.body.ingestion_status, "quarantined");
  const result = await poll(
    () => loadCase(invocation.messageId),
    (state) => state?.ingestion.status === "quarantined",
    input.caseName,
  );
  assert.equal(result.ingestion.quarantine_reason, "UNVERIFIED_FORWARDER");
  assert.equal(result.jobs.filter((job) => job.job_type === "parse_forwarded_email").length, 0);
  assert.equal(result.email, null);
  return { invocation, result };
}

async function cleanup() {
  const exactMessageIds = [...messageIds.values()];
  if (exactMessageIds.length) {
    const { data: ingestions } = await service.from("ei_ingestions")
      .select("id,raw_eml_path,postmark_payload_path")
      .in("postmark_message_id", exactMessageIds);
    const ingestionIds = (ingestions ?? []).map((row) => row.id);
    if (ingestionIds.length) {
      const { data: emails } = await service.from("ei_emails").select("id").in("ingestion_id", ingestionIds);
      const emailIds = (emails ?? []).map((row) => row.id);
      if (emailIds.length) {
        const [{ data: attachments }, { data: previews }] = await Promise.all([
          service.from("ei_attachments").select("storage_path").in("email_id", emailIds),
          service.from("ei_preview_artifacts").select("storage_path").in("email_id", emailIds),
        ]);
        const attachmentPaths = (attachments ?? []).map((row) => row.storage_path).filter(Boolean);
        const previewPaths = (previews ?? []).map((row) => row.storage_path).filter(Boolean);
        if (attachmentPaths.length) await service.storage.from("attachments").remove(attachmentPaths);
        if (previewPaths.length) await service.storage.from("email-previews").remove(previewPaths);
        await service.from("ei_collection_emails").delete().in("email_id", emailIds);
        await service.from("ei_field_candidates").delete().in("email_id", emailIds);
        await service.from("ei_corrections").delete().in("email_id", emailIds);
        await service.from("ei_annotations").delete().in("email_id", emailIds);
        await service.from("ei_participants").delete().in("email_id", emailIds);
        await service.from("ei_blocked_attachments").delete().in("email_id", emailIds);
        await service.from("ei_attachments").delete().in("email_id", emailIds);
        await service.from("ei_preview_artifacts").delete().in("email_id", emailIds);
        await service.from("ei_preview_generations").delete().in("email_id", emailIds);
        await service.from("ei_processing_jobs").delete().in("email_id", emailIds);
        await service.from("ei_emails").delete().in("id", emailIds);
      }
      await service.from("ei_processing_jobs").delete().in("ingestion_id", ingestionIds);
      await service.from("ei_ingestions").delete().in("id", ingestionIds);
      const rawPaths = (ingestions ?? []).map((row) => row.raw_eml_path).filter(Boolean);
      const payloadPaths = (ingestions ?? []).map((row) => row.postmark_payload_path).filter(Boolean);
      if (rawPaths.length) await service.storage.from("raw-emails").remove(rawPaths);
      if (payloadPaths.length) await service.storage.from("processing-artifacts").remove(payloadPaths);
    }
  }
  if (createdAddressIds.length) {
    await service.from("ei_verified_email_addresses").delete().in("id", createdAddressIds);
  }
  if (testUserId) await service.auth.admin.deleteUser(testUserId);
}

try {
  const { data: ctrlprintHandle, error: handleError } = await service.from("ei_capture_handles")
    .select("user_id,handle,status")
    .eq("handle", "ctrlprint")
    .eq("status", "active")
    .single();
  assert.ifError(handleError);
  const ctrlprintUserId = ctrlprintHandle.user_id;

  const { data: allowlistedRows, error: allowlistedError } = await service.from("ei_verified_email_addresses")
    .select("email_normalized,is_verified,disabled_at,user_id")
    .in("email_normalized", ["dmitriy@ctrlprint.se", "yasinsky.dv@gmail.com"]);
  assert.ifError(allowlistedError);
  assert.equal(allowlistedRows.length, 2);
  for (const row of allowlistedRows) {
    assert.equal(row.user_id, ctrlprintUserId);
    assert.equal(row.is_verified, false);
    assert.equal(row.disabled_at, null);
  }

  const testUserEmail = `ei-hotfix-matrix-${marker}@example.com`;
  const created = await service.auth.admin.createUser({ email: testUserEmail, email_confirm: true });
  assert.ifError(created.error);
  testUserId = created.data.user.id;
  const { data: testHandle, error: testHandleError } = await service.from("ei_capture_handles")
    .select("handle")
    .eq("user_id", testUserId)
    .eq("status", "active")
    .single();
  assert.ifError(testHandleError);

  const verifiedSender = `verified-${marker}@example.com`;
  const pendingSender = `pending-${marker}@example.com`;
  const addressRows = [
    {
      id: randomUUID(),
      user_id: ctrlprintUserId,
      email_raw: verifiedSender,
      email_normalized: verifiedSender,
      is_verified: true,
      verified_at: new Date().toISOString(),
    },
    {
      id: randomUUID(),
      user_id: ctrlprintUserId,
      email_raw: pendingSender,
      email_normalized: pendingSender,
      is_verified: false,
    },
    {
      id: randomUUID(),
      user_id: testUserId,
      email_raw: "yasinsky.dv@gmail.com",
      email_normalized: "yasinsky.dv@gmail.com",
      is_verified: false,
      disabled_at: new Date().toISOString(),
    },
  ];
  const { error: addressInsertError } = await service.from("ei_verified_email_addresses").insert(addressRows);
  assert.ifError(addressInsertError);
  createdAddressIds.push(...addressRows.slice(0, 2).map((row) => row.id));

  const ctrlprintRecipient = "ctrlprint.hi@inbound.pmm.zone";
  const firstAllowlisted = await assertPositive({
    caseName: "allowlisted-gmail",
    sender: "yasinsky.dv@gmail.com",
    recipient: ctrlprintRecipient,
    withAttachmentPolicy: true,
  });
  const secondAllowlisted = await assertPositive({
    caseName: "allowlisted-ctrlprint",
    sender: "dmitriy@ctrlprint.se",
    recipient: ctrlprintRecipient,
  });
  const verified = await assertPositive({
    caseName: "verified",
    sender: verifiedSender,
    recipient: ctrlprintRecipient,
  });
  const missingOptionalField = await assertPositive({
    caseName: "missing-optional-field",
    sender: "yasinsky.dv@gmail.com",
    recipient: ctrlprintRecipient,
    omitOriginalSentAt: true,
  });
  const pending = await assertQuarantined({
    caseName: "pending-not-allowlisted",
    sender: pendingSender,
    recipient: ctrlprintRecipient,
  });
  const disabled = await assertQuarantined({
    caseName: "disabled-allowlisted",
    sender: "yasinsky.dv@gmail.com",
    recipient: `${testHandle.handle}.hi@inbound.pmm.zone`,
  });
  const otherAccount = await assertQuarantined({
    caseName: "allowlisted-other-account",
    sender: "dmitriy@ctrlprint.se",
    recipient: `${testHandle.handle}.hi@inbound.pmm.zone`,
  });
  const unknown = await invokeInbound({
    caseName: "unknown-handle",
    sender: "yasinsky.dv@gmail.com",
    recipient: `missing-${marker}.hi@inbound.pmm.zone`,
  });
  assert.deepEqual(unknown.body, { status: "rejected" });
  assert.equal(await loadCase(unknown.messageId), null);

  const emailId = firstAllowlisted.result.email.id;
  const [
    { data: accepted, error: acceptedError },
    { data: blocked, error: blockedError },
    { data: missingSentAt, error: missingSentAtError },
  ] = await Promise.all([
    service.from("ei_attachments")
      .select("filename,detected_content_type,byte_size,checksum,storage_bucket,storage_path")
      .eq("email_id", emailId),
    service.from("ei_blocked_attachments")
      .select("filename,detected_content_type,byte_size,reason")
      .eq("email_id", emailId),
    service.from("ei_field_candidates")
      .select("candidate_value_json,is_selected")
      .eq("email_id", missingOptionalField.result.email.id)
      .eq("field_name", "original_sent_at")
      .single(),
  ]);
  assert.ifError(acceptedError);
  assert.ifError(blockedError);
  assert.ifError(missingSentAtError);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].filename, "accepted.txt");
  assert.equal(accepted[0].detected_content_type, "text/plain");
  assert.ok(accepted[0].byte_size > 0);
  assert.match(accepted[0].checksum, /^[0-9a-f]{64}$/);
  assert.ok(accepted[0].storage_path);
  assert.deepEqual(blocked, [{
    filename: "rejected.zip",
    detected_content_type: "application/zip",
    byte_size: 8,
    reason: "ATTACHMENT_TYPE_NOT_ALLOWED",
  }]);
  assert.equal(missingSentAt.candidate_value_json, null);
  assert.equal(missingSentAt.is_selected, false);

  console.log(JSON.stringify({
    recipient_parsed_to_user_id: firstAllowlisted.result.ingestion.user_id,
    ctrlprint_user_id: ctrlprintUserId,
    cases: {
      allowlisted_gmail: firstAllowlisted.result.ingestion.status,
      allowlisted_ctrlprint: secondAllowlisted.result.ingestion.status,
      verified: verified.result.ingestion.status,
      missing_optional_field: missingOptionalField.result.ingestion.status,
      pending_not_allowlisted: pending.result.ingestion.status,
      disabled_allowlisted: disabled.result.ingestion.status,
      allowlisted_other_account: otherAccount.result.ingestion.status,
      unknown_handle: unknown.body.status,
    },
    attachment_policy: {
      accepted: accepted.map((row) => ({
        filename: row.filename,
        detected_content_type: row.detected_content_type,
        byte_size: row.byte_size,
        checksum: row.checksum,
      })),
      blocked,
    },
    message_ids: Object.fromEntries(messageIds),
  }, null, 2));
} finally {
  await cleanup();
}

const generatedMessageIds = [...messageIds.values()];
const [remainingIngestions, remainingAddresses, remainingTemporaryHandles] = await Promise.all([
  service.from("ei_ingestions")
    .select("id", { count: "exact", head: true })
    .in("postmark_message_id", generatedMessageIds),
  service.from("ei_verified_email_addresses")
    .select("id", { count: "exact", head: true })
    .in("id", createdAddressIds),
  service.from("ei_capture_handles")
    .select("handle", { count: "exact", head: true })
    .eq("user_id", testUserId),
]);
assert.ifError(remainingIngestions.error);
assert.ifError(remainingAddresses.error);
assert.ifError(remainingTemporaryHandles.error);
assert.equal(remainingIngestions.count, 0);
assert.equal(remainingAddresses.count, 0);
assert.equal(remainingTemporaryHandles.count, 0);
console.log(JSON.stringify({ cleanup_verified: true }));
