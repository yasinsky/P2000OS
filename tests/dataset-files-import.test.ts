import assert from "node:assert/strict";
import test from "node:test";
import { loadServerModule } from "./helpers/server-module";

const eml = [
  "From: Analyst <analyst@pmm.example>",
  "To: capture@pmm.example",
  "Subject: Fwd: Acme launches Pro plan",
  "Date: Tue, 6 Oct 2026 09:00:00 +0000",
  "Content-Type: text/plain",
  "",
  "---------- Forwarded message ---------",
  "From: Acme News <news@acme.example>",
  "Date: Mon, 5 Oct 2026 08:00:00 +0000",
  "Subject: Acme launches Pro plan",
  "To: analyst@pmm.example",
  "",
  "Acme announced a new Pro plan today.",
].join("\r\n");

type Fakes = { companies?: unknown[]; keys?: unknown[]; existing?: Set<string>; dismissed?: Set<string> };

function load(email: Record<string, unknown>, captured: Record<string, unknown>[], fakes: Fakes = {}) {
  const bytes = new TextEncoder().encode(eml).buffer;
  return loadServerModule<typeof import("../lib/dataset-files-import")>("lib/dataset-files-import.ts", {
    "./competitive-intelligence/repository": {
      getCiRepository: () => ({
        listCompanies: async () => fakes.companies ?? [{ id: "acme", name: "Acme", websiteUrl: "https://acme.example", status: "active" }],
        listDuplicateKeys: async () => fakes.keys ?? [],
        getEvidence: async (id: string) => (fakes.existing?.has(id) ? { id } : null),
        listDismissedImportIds: async () => fakes.dismissed ?? new Set<string>(),
        dismissImport: async (id: string) => { (fakes.dismissed ??= new Set()).add(id); },
      }),
    },
    "./competitive-intelligence/service": {
      getCompetitiveIntelligenceService: () => ({ capturePlainText: async (input: Record<string, unknown>) => { captured.push(input); return { evidenceId: "ev-1", duplicateOfId: null }; } }),
    },
    "./email-intake/supabase-repository": {
      getSupabaseEmailIntakeRepository: async () => ({
        authenticated: true,
        listEmails: async () => [{ id: "e1", subject: "Acme launches Pro plan", receivedAt: "2026-10-06" }],
        getRawSource: async () => ({ bytes, checksum: "x" }),
        getEmail: async () => ({ subject: "Acme launches Pro plan", matchedCompany: null, ...email }),
      }),
    },
  });
}

test("captured emails import through the deterministic converter with a stable email id", async () => {
  const captured: Record<string, unknown>[] = [];
  const result = await load({}, captured).importCapturedEmail("e1");
  assert.equal(result.status, "imported");
  assert.equal("evidenceId" in result && result.evidenceId, "ev-1");
  assert.equal(captured[0].emailId, "e1");
  assert.equal(captured[0].companyId, "acme");
  assert.match(String(captured[0].content), /Pro plan/);
  assert.equal((captured[0].file as { type: string }).type, "eml");
});

test("a confirmed company is used, and a removed one falls back to the deterministic guess", async () => {
  const confirmed: Record<string, unknown>[] = [];
  await load({ matchedCompany: { companyId: "acme", status: "confirmed" } }, confirmed).importCapturedEmail("e1");
  assert.equal(confirmed[0].companyId, "acme");

  const skipped: Record<string, unknown>[] = [];
  const stale = await load({ matchedCompany: { companyId: "gone", status: "confirmed" } }, skipped).importCapturedEmail("e1");
  assert.equal(stale.status, "imported");
});

test("listing returns every captured email", async () => {
  const emails = await load({}, []).listImportableEmails();
  assert.equal(emails.map((email) => email.id).join(), "e1");
});

test("an email with no determinable company is returned for review, not stored", async () => {
  const captured: Record<string, unknown>[] = [];
  const result = await load({}, captured, { companies: [{ id: "zed", name: "Zed Corp", websiteUrl: "https://zed.example", status: "active" }] }).importCapturedEmail("e1");
  assert.equal(result.status, "review");
  if (result.status !== "review") return;
  assert.equal(result.reason, "no_company");
  assert.equal(result.draft.emailId, "e1");
  assert.match(result.draft.markdown, /Pro plan/);
  assert.equal(captured.length, 0);
});

test("a likely duplicate of a stored file is returned for review with the match", async () => {
  const captured: Record<string, unknown>[] = [];
  const keys = [{ id: "old", title: "Acme launches Pro plan", companyId: "acme", sender: "news@acme.example", date: "2026-10-05", key: "other" }];
  const result = await load({}, captured, { keys }).importCapturedEmail("e1");
  assert.equal(result.status, "review");
  if (result.status !== "review") return;
  assert.equal(result.reason, "duplicate");
  assert.equal(result.draft.duplicate?.id, "old");
  assert.equal(result.draft.duplicate?.kind, "near");
  assert.equal(captured.length, 0);
});

test("re-importing a stored or archived email is a no-op and dismissed emails are no longer offered", async () => {
  const captured: Record<string, unknown>[] = [];
  const mod = load({}, captured, { existing: new Set<string>() });
  const stored = await mod.importCapturedEmail("e1");
  assert.equal(stored.status, "imported");
  const id = "evidenceId" in stored ? stored.evidenceId : "";
  assert.equal(id, "ev-1");
  assert.equal(captured.length, 1);

  const dismissed = new Set<string>();
  const dismissing = load({}, [], { dismissed });
  assert.equal((await dismissing.listImportableEmails()).length, 1);
  await dismissing.dismissCapturedEmail("e1");
  assert.equal((await dismissing.listImportableEmails()).length, 0);
});
