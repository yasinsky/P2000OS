import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { LINK_EVIDENCE_COLUMNS, mapSupabaseEmailListItems } from "../lib/email-intake/supabase-repository";

type EmailRows = Parameters<typeof mapSupabaseEmailListItems>[0];
type AnnotationRows = Parameters<typeof mapSupabaseEmailListItems>[1];

const emails = [
  {
    id: "email-review",
    ingestion_id: "ingestion-review",
    subject_raw: null,
    original_sender_name: null,
    original_sender_email_raw: null,
    original_sender_email_normalized: null,
    sent_at: null,
    received_at: "2026-08-04T21:01:07.000Z",
    parsing_status: "needs_review",
    overall_confidence: 0.18,
    duplicate_of_email_id: null,
    has_attachments: false,
    created_at: "2026-08-04T21:01:08.000Z",
    body_text: "Direct message without a forwarded boundary",
    archived_at: null,
    deleted_at: null,
    matched_company_id: null,
    matched_company_name: null,
    matched_company_confidence: null,
    matched_company_status: null,
    matched_company_evidence_id: null,
  },
  {
    id: "email-duplicate",
    ingestion_id: "ingestion-duplicate",
    subject_raw: "Webinar invitation",
    original_sender_name: "Wistia",
    original_sender_email_raw: "events@example.com",
    original_sender_email_normalized: "events@example.com",
    sent_at: "2026-08-04T20:55:06.000Z",
    received_at: "2026-08-04T20:55:06.000Z",
    parsing_status: "duplicate",
    overall_confidence: 0.96,
    duplicate_of_email_id: "email-canonical",
    has_attachments: false,
    created_at: "2026-08-04T20:55:07.000Z",
    body_text: "Join the webinar",
    archived_at: null,
    deleted_at: null,
    matched_company_id: null,
    matched_company_name: null,
    matched_company_confidence: null,
    matched_company_status: null,
    matched_company_evidence_id: null,
  },
] satisfies EmailRows;

const annotations = [{
  email_id: "email-review",
  note_text: "Needs product review",
  created_at: "2026-08-04T21:01:09.000Z",
}] satisfies AnnotationRows;

test("Supabase email rows map to the existing Inbox and Review UI contract", () => {
  const rows = mapSupabaseEmailListItems(emails, annotations);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].parsingStatus, "needs_review");
  assert.equal(rows[0].noteText, "Needs product review");
  assert.equal(rows[1].parsingStatus, "duplicate");
  assert.equal(rows[1].duplicateOfEmailId, "email-canonical");
});

test("Supabase search reports whether the match came from note, subject, or source", () => {
  const noteMatch = mapSupabaseEmailListItems(emails, annotations, { query: "product review" });
  const subjectMatch = mapSupabaseEmailListItems(emails, annotations, { query: "webinar invitation" });
  const sourceMatch = mapSupabaseEmailListItems(emails, annotations, { query: "forwarded boundary" });
  assert.deepEqual(noteMatch.map((row) => row.matchedDocumentType), ["user_note"]);
  assert.deepEqual(subjectMatch.map((row) => row.matchedDocumentType), ["subject"]);
  assert.deepEqual(sourceMatch.map((row) => row.matchedDocumentType), ["original_email"]);
});

test("visible Email Intake routes use the Supabase repository instead of D1", async () => {
  const source = await readFile("lib/dataset-files-import.ts", "utf8");
  assert.match(source, /getSupabaseEmailIntakeRepository/);
  assert.doesNotMatch(source, /getEmailIntakeRepository/);
});

test("single sign-in: Supabase identity comes from Cloudflare Access, never a separate sign-in", async () => {
  const [workerConfig, serverClient, coreMigration, betaGate] = await Promise.all([
    readFile("wrangler.jsonc", "utf8"),
    readFile("lib/supabase/server.ts", "utf8"),
    readFile("supabase/migrations/20260804082453_ei_core_schema.sql", "utf8"),
    readFile("docs/email-intake-identity-bridge-beta-readiness.md", "utf8"),
  ]);
  assert.match(workerConfig, /"EMAIL_INTAKE_ACCESS_BRIDGE_ENABLED": "true"/);
  assert.match(serverClient, /createCloudflareAccessSupabaseContext/);
  assert.doesNotMatch(serverClient, /SUPABASE_SERVICE_ROLE_KEY|signInWithOtp/);
  assert.match(coreMigration, /profiles_select_own[\s\S]*auth\.uid\(\) = id/);
  assert.match(coreMigration, /emails_select_own[\s\S]*auth\.uid\(\) = user_id/);
  assert.match(betaGate, /before onboarding a second user/i);
  for (const gone of ["app/email-intake/sign-in/page.tsx", "app/auth/callback/route.ts", "middleware.ts"]) {
    await assert.rejects(readFile(gone, "utf8"), { code: "ENOENT" });
  }
});

test("correction RPC is tenant-scoped and preserves null old values", async () => {
  const migration = await readFile("supabase/migrations/20260804212000_email_intake_owner_corrections.sql", "utf8");
  assert.match(migration, /user_id = auth\.uid\(\)/);
  assert.match(migration, /coalesce\(to_jsonb\(old_value\), 'null'::jsonb\)/);
  assert.match(migration, /security definer/);
  assert.match(migration, /grant execute[\s\S]*to authenticated/);
});

test("every selected link-evidence column is covered by the Supabase migration history", async () => {
  const migrationDirectory = "supabase/migrations";
  const migrationNames = (await readdir(migrationDirectory)).filter((name) => name.endsWith(".sql"));
  const migrations = await Promise.all(migrationNames.map((name) => readFile(`${migrationDirectory}/${name}`, "utf8")));
  const linkEvidenceSchemaStatements = migrations.flatMap((sql) => [
    ...sql.matchAll(/create table(?: if not exists)? public\.ei_email_link_evidence\s*\([\s\S]*?\);/gi),
    ...sql.matchAll(/alter table public\.ei_email_link_evidence[\s\S]*?;/gi),
  ]).map((match) => match[0]).join("\n");

  assert.ok(linkEvidenceSchemaStatements, "migration history must define ei_email_link_evidence");
  for (const column of LINK_EVIDENCE_COLUMNS) {
    assert.match(
      linkEvidenceSchemaStatements,
      new RegExp(`\\b${column}\\b`, "i"),
      `LINK_EVIDENCE_SELECT column ${column} has no migration coverage`,
    );
  }
});
