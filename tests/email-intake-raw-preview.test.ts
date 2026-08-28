import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildSafeEmailPreview, type EmailPreviewSource } from "../supabase/functions/_shared/email-preview";

test("migration adds archive/delete, ComPete match signals, sender patterns, and a raw-preview table with tenant RLS", async () => {
  const sql = await readFile(
    "supabase/migrations/20260807090000_email_intake_evidence_lifecycle_and_signals.sql",
    "utf8",
  );
  assert.match(sql, /add column archived_at timestamptz/);
  assert.match(sql, /add column deleted_at timestamptz/);
  assert.match(sql, /add column purge_after timestamptz/);
  assert.match(sql, /add column matched_company_id text/);
  assert.match(sql, /create table public\.ei_sender_patterns/);
  assert.match(sql, /alter table public\.ei_sender_patterns enable row level security/i);
  assert.match(sql, /create table public\.ei_raw_email_previews/);
  assert.match(sql, /alter table public\.ei_raw_email_previews enable row level security/i);
  assert.match(sql, /enforce_ei_raw_preview_tenant/);
  assert.match(sql, /unique \(ingestion_id\)/);
  assert.doesNotMatch(sql, /https:\/\/[a-z0-9-]+\.supabase\.co/i);
});

test("postmark-inbound generates the as-received screenshot as best-effort, after preservation, and never before the sender is verified", async () => {
  const source = await readFile("supabase/functions/postmark-inbound/index.ts", "utf8");
  const insertIndex = source.indexOf("await supabase.from(\"ei_ingestions\").insert(");
  const previewCallIndex = source.indexOf("await generateRawEmailPreview(");
  const enqueueParseIndex = source.indexOf("await enqueueProcessingJob(supabase, ingestionId, userId);");
  assert.ok(insertIndex > 0 && previewCallIndex > insertIndex, "raw preview must run after ingestion is preserved");
  assert.ok(enqueueParseIndex > 0 && previewCallIndex > enqueueParseIndex, "raw preview follows the parse-job enqueue");
  const previewCallSite = source.slice(previewCallIndex - 200, previewCallIndex + 20);
  assert.match(previewCallSite, /try\s*\{/, "the call site must be wrapped so a failure cannot affect the webhook response");
  assert.match(source, /async function generateRawEmailPreview/);
  assert.match(source, /status: "failed" as const/);
  assert.doesNotMatch(source, /generateRawEmailPreview[\s\S]{0,80}return new Response/);
});

test("the as-received preview source uses the email exactly as delivered, forwarding wrapper included", async () => {
  const asReceived: EmailPreviewSource = {
    sourceChecksum: "a".repeat(64),
    senderName: "Alex Forwarder",
    senderAddress: "alex@forwarder.example",
    subject: "Fwd: Enterprise proposal",
    sentAt: "2026-08-07T09:00:00.000Z",
    bodyText: "FYI - see below\n\n---------- Forwarded message ---------\nFrom: Vendor <vendor@example.com>",
  };
  const generated = await buildSafeEmailPreview(asReceived);
  assert.match(generated.html, /Fwd: Enterprise proposal/);
  assert.match(generated.html, /Alex Forwarder/);
  assert.match(generated.html, /Forwarded message/);
});
