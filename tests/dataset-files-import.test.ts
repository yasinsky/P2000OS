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

function load(email: Record<string, unknown>, captured: Record<string, unknown>[]) {
  const bytes = new TextEncoder().encode(eml).buffer;
  return loadServerModule<typeof import("../lib/dataset-files-import")>("lib/dataset-files-import.ts", {
    "./competitive-intelligence/repository": {
      getCiRepository: () => ({ listCompanies: async () => [{ id: "acme", name: "Acme", websiteUrl: "https://acme.example", status: "active" }] }),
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
