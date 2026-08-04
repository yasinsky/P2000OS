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
  let last = null;
  while (Date.now() < deadline) {
    last = await load();
    if (accept(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last)}`);
}

const env = parseEnv(await readFile(".env.local", "utf8"));
for (const name of [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "POSTMARK_WEBHOOK_SECRET",
]) assert.ok(env[name], `${name} is required in .env.local`);

const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const service = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(supabaseUrl, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const marker = randomBytes(7).toString("hex");
const emailLocalPart = `capture-${marker}`;
const userEmail = `${emailLocalPart}@example.com`;
const senderEmail = `sender-${marker}@example.com`;
const password = `Ei-${randomBytes(24).toString("base64url")}!`;
const changedHandle = `changed-${marker}`;
const messageId = `capture-policy-${randomUUID()}`;
let userId = null;
let ingestionId = null;
let emailId = null;

async function invokeInbound(recipient, id, rawEmail) {
  const response = await fetch(`${supabaseUrl}/functions/v1/postmark-inbound?secret=${encodeURIComponent(env.POSTMARK_WEBHOOK_SECRET)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      From: `Verified Sender <${senderEmail}>`,
      FromFull: { Email: senderEmail, Name: "Verified Sender" },
      To: recipient,
      ToFull: [{ Email: recipient, Name: "" }],
      OriginalRecipient: recipient,
      Subject: "Fwd: Personalized address verification",
      Date: new Date().toISOString(),
      MessageID: id,
      TextBody: "",
      HtmlBody: "",
      RawEmail: rawEmail,
      Attachments: [],
      MailboxHash: recipient.split("@", 1)[0],
    }),
  });
  const text = await response.text();
  assert.ok(response.ok, `postmark-inbound returned ${response.status}: ${text}`);
  return JSON.parse(text);
}

async function cleanup() {
  if (emailId) {
    const { data: attachments } = await service.from("ei_attachments").select("storage_path").eq("email_id", emailId);
    if (attachments?.length) await service.storage.from("attachments").remove(attachments.map((row) => row.storage_path));
    const { data: artifacts } = await service.from("ei_preview_artifacts").select("storage_path").eq("email_id", emailId);
    if (artifacts?.length) await service.storage.from("email-previews").remove(artifacts.map((row) => row.storage_path));
    await service.from("ei_processing_jobs").delete().eq("email_id", emailId);
    await service.from("ei_preview_artifacts").delete().eq("email_id", emailId);
    await service.from("ei_preview_generations").delete().eq("email_id", emailId);
    await service.from("ei_collection_emails").delete().eq("email_id", emailId);
    await service.from("ei_field_candidates").delete().eq("email_id", emailId);
    await service.from("ei_corrections").delete().eq("email_id", emailId);
    await service.from("ei_annotations").delete().eq("email_id", emailId);
    await service.from("ei_participants").delete().eq("email_id", emailId);
    await service.from("ei_blocked_attachments").delete().eq("email_id", emailId);
    await service.from("ei_attachments").delete().eq("email_id", emailId);
    await service.from("ei_emails").delete().eq("id", emailId);
  }
  if (ingestionId) {
    const { data: ingestion } = await service.from("ei_ingestions")
      .select("raw_eml_path,postmark_payload_path")
      .eq("id", ingestionId)
      .maybeSingle();
    if (ingestion?.raw_eml_path) await service.storage.from("raw-emails").remove([ingestion.raw_eml_path]);
    if (ingestion?.postmark_payload_path) await service.storage.from("processing-artifacts").remove([ingestion.postmark_payload_path]);
    await service.from("ei_processing_jobs").delete().eq("ingestion_id", ingestionId);
    await service.from("ei_ingestions").delete().eq("id", ingestionId);
  }
  await service.from("ei_verified_email_addresses").delete().eq("email_normalized", senderEmail);
  if (userId) await service.auth.admin.deleteUser(userId);
}

try {
  const created = await service.auth.admin.createUser({ email: userEmail, password, email_confirm: true });
  assert.ifError(created.error);
  userId = created.data.user.id;

  const { data: assigned, error: assignedError } = await service.from("ei_capture_handles")
    .select("id,handle,status")
    .eq("user_id", userId)
    .eq("status", "active")
    .single();
  assert.ifError(assignedError);
  assert.equal(assigned.handle, emailLocalPart);

  const signIn = await anon.auth.signInWithPassword({ email: userEmail, password });
  assert.ifError(signIn.error);

  const reserved = await anon.rpc("set_ei_capture_handle", { desired_handle: "admin" });
  assert.match(reserved.error?.message ?? "", /EI_CAPTURE_HANDLE_RESERVED/);

  const changed = await anon.rpc("set_ei_capture_handle", { desired_handle: changedHandle });
  assert.ifError(changed.error);
  assert.equal(changed.data?.[0]?.handle, changedHandle);
  const { data: lifecycle, error: lifecycleError } = await service.from("ei_capture_handles")
    .select("handle,status,rotated_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  assert.ifError(lifecycleError);
  assert.deepEqual(lifecycle.map((row) => [row.handle, row.status]), [
    [emailLocalPart, "rotated"],
    [changedHandle, "active"],
  ]);
  assert.ok(lifecycle[0].rotated_at);

  const oldRecipient = `${emailLocalPart}.hi@inbound.example.com`;
  const oldResult = await invokeInbound(oldRecipient, `old-${messageId}`, "From: sender@example.com\r\nTo: old@example.com\r\n\r\nOld address");
  assert.equal(oldResult.status, "rejected");

  const { error: verifiedError } = await service.from("ei_verified_email_addresses").insert({
    id: randomUUID(),
    user_id: userId,
    email_raw: senderEmail,
    email_normalized: senderEmail,
    is_verified: true,
    verified_at: new Date().toISOString(),
  });
  assert.ifError(verifiedError);

  const boundary = `policy-${marker}`;
  const rawEmail = [
    `From: Verified Sender <${senderEmail}>`,
    `To: ${changedHandle}.hi@inbound.example.com`,
    "Subject: Fwd: Personalized address verification",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary=\"${boundary}\"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Forwarding note for the audit.\r\n\r\n---------- Forwarded message ---------\r\nFrom: Buyer <buyer@example.com>\r\nDate: 2026-08-04T10:00:00Z\r\nSubject: Safe attachment policy\r\nTo: sales@example.com\r\n\r\nPlease preserve this evidence.",
    `--${boundary}`,
    "Content-Type: application/pdf; name=safe.pdf",
    "Content-Disposition: attachment; filename=safe.pdf",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("%PDF-1.7\nverification").toString("base64"),
    `--${boundary}`,
    "Content-Type: text/plain; name=run.sh",
    "Content-Disposition: attachment; filename=run.sh",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("#!/bin/sh\necho unsafe\n").toString("base64"),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const accepted = await invokeInbound(`${changedHandle}.hi@inbound.example.com`, messageId, rawEmail);
  assert.equal(accepted.status, "accepted");

  const completed = await poll(async () => {
    const { data: ingestion } = await service.from("ei_ingestions")
      .select("id,status,failure_code")
      .eq("postmark_message_id", messageId)
      .maybeSingle();
    if (!ingestion) return null;
    ingestionId = ingestion.id;
    const { data: email } = await service.from("ei_emails").select("id,parsing_status").eq("ingestion_id", ingestion.id).maybeSingle();
    if (email) emailId = email.id;
    const { data: job } = await service.from("ei_processing_jobs")
      .select("status,failure_code")
      .eq("ingestion_id", ingestion.id)
      .eq("job_type", "parse_forwarded_email")
      .maybeSingle();
    return { ingestion, email, job };
  }, (state) => state?.job?.status === "completed", "personalized-address ingestion");
  assert.notEqual(completed.ingestion.status, "failed");

  const [{ data: attachments, error: attachmentError }, { data: blocked, error: blockedError }] = await Promise.all([
    service.from("ei_attachments").select("filename,detected_content_type").eq("email_id", emailId),
    service.from("ei_blocked_attachments").select("filename,detected_content_type,reason,byte_size").eq("email_id", emailId),
  ]);
  assert.ifError(attachmentError);
  assert.ifError(blockedError);
  assert.deepEqual(attachments, [{ filename: "safe.pdf", detected_content_type: "application/pdf" }]);
  assert.deepEqual(blocked, [{
    filename: "run.sh",
    detected_content_type: "text/x-script",
    reason: "ATTACHMENT_TYPE_NOT_ALLOWED",
    byte_size: 22,
  }]);

  console.log(JSON.stringify({
    signup_handle: assigned.handle,
    changed_handle: changedHandle,
    old_address_status: oldResult.status,
    ingestion_status: completed.ingestion.status,
    accepted_attachments: attachments.length,
    blocked_attachments: blocked.length,
  }));
} finally {
  await cleanup();
}
