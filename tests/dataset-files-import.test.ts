import assert from "node:assert/strict";
import test from "node:test";
import { CiValidationError } from "../lib/competitive-intelligence/types";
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

type Fakes = { companies?: unknown[]; keys?: unknown[]; imported?: Map<string, string>; dismissed?: Set<string>; owned?: boolean; emails?: Record<string, unknown>[] };

function load(email: Record<string, unknown>, captured: Record<string, unknown>[], fakes: Fakes = {}) {
  const bytes = new TextEncoder().encode(eml).buffer;
  const imported = fakes.imported ?? new Map<string, string>();
  return loadServerModule<typeof import("../lib/dataset-files-import")>("lib/dataset-files-import.ts", {
    "./competitive-intelligence/repository": {
      getCiRepository: () => ({
        listCompanies: async () => fakes.companies ?? [{ id: "acme", name: "Acme", websiteUrl: "https://acme.example", status: "active" }],
        listDuplicateKeys: async () => fakes.keys ?? [],
        listImportedEmails: async () => imported,
        listDismissedImportIds: async () => fakes.dismissed ?? new Set<string>(),
        dismissImport: async (id: string) => { (fakes.dismissed ??= new Set()).add(id); },
      }),
    },
    "./competitive-intelligence/service": {
      getCompetitiveIntelligenceService: () => ({ capturePlainText: async (input: Record<string, unknown>) => { captured.push(input); imported.set(String(input.emailId), "ev-1"); return { evidenceId: "ev-1", duplicateOfId: null }; } }),
    },
    "./email-intake/supabase-repository": {
      getSupabaseEmailIntakeRepository: async () => ({
        authenticated: true,
        listEmails: async () => fakes.emails ?? [{ id: "e1", subject: "Acme launches Pro plan", receivedAt: "2026-10-06", parsingStatus: "processed" }],
        getRawSource: async () => fakes.owned === false ? null : ({ bytes, checksum: "x" }),
        getEmail: async () => fakes.owned === false ? null : ({ subject: "Acme launches Pro plan", matchedCompany: null, ...email }),
      }),
    },
  });
}

test("even a matched captured email requires manual review and explicit dataset sharing", async () => {
  const captured: Record<string, unknown>[] = [];
  const mod = load({}, captured);
  const result = await mod.importCapturedEmail("e1");
  assert.equal(result.status, "review");
  assert.equal(captured.length, 0);
  if (result.status !== "review") return;
  assert.equal(result.reason, "confirm");
  assert.equal(result.draft.companyId, "acme");
  const input = { emailId: result.draft.emailId, companyId: result.draft.companyId, content: result.draft.markdown, title: "Reviewed document title" };
  await assert.rejects(mod.confirmCapturedEmail(input), /Confirm copying/);
  assert.equal(captured.length, 0);
  const added = await mod.confirmCapturedEmail({ ...input, shareWithDataset: true });
  assert.equal(added.status, "added");
  assert.equal(captured[0].emailId, "e1");
  assert.equal(captured[0].companyId, "acme");
  assert.match(String(captured[0].content), /Pro plan/);
});

test("a confirmed company is used, and a removed one falls back to the deterministic guess", async () => {
  const confirmed: Record<string, unknown>[] = [];
  const prepared = await load({ matchedCompany: { companyId: "acme", status: "confirmed" } }, confirmed).importCapturedEmail("e1");
  assert.equal(prepared.status === "review" && prepared.draft.companyId, "acme");
  assert.equal(confirmed.length, 0);

  const skipped: Record<string, unknown>[] = [];
  const stale = await load({ matchedCompany: { companyId: "gone", status: "confirmed" } }, skipped).importCapturedEmail("e1");
  assert.equal(stale.status === "review" && stale.draft.companyId, "acme");
});

test("listing preserves the account-private repository window and labels pending capture", async () => {
  const emails = await load({}, []).listImportableEmails();
  assert.equal(emails.map((email) => email.id).join(), "e1");
  assert.equal(emails[0].status, "pending");
});

test("inventory distinguishes parsing review, errors, imported and dismissed emails without writes", async () => {
  const captured: Record<string, unknown>[] = [];
  const statuses = ["processed", "needs_review", "duplicate", "failed", "quarantined", "processed", "processed"];
  const mod = load({}, captured, {
    emails: statuses.map((parsingStatus, index) => ({ id: `e${index}`, subject: `Email ${index}`, receivedAt: "2026-10-06", parsingStatus })),
    imported: new Map([["e5", "existing-evidence"]]), dismissed: new Set(["e6"]),
  });
  const inventory = await mod.listImportableEmails();
  assert.equal(inventory.map((email) => email.status).join(), "pending,review,review,failed,failed,already_present,dismissed");
  assert.equal(inventory[5].evidenceId, "existing-evidence");
  assert.equal(captured.length, 0);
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
  const mod = load({}, captured);
  await mod.confirmCapturedEmail({ emailId: "e1", companyId: "acme", title: "Confirmed", content: "Text", shareWithDataset: true });
  assert.equal(captured.length, 1);
  const repeated = await mod.confirmCapturedEmail({ emailId: "e1", companyId: "other", shareWithDataset: true });
  assert.equal(repeated.status, "already_present");
  assert.equal(captured.length, 1, "repeat does not write or change company");
  assert.equal((await mod.importCapturedEmail("e1")).status, "already_present");
  assert.equal((await mod.listImportableEmails())[0].status, "already_present");

  const dismissed = new Set<string>();
  const dismissing = load({}, [], { dismissed });
  assert.equal((await dismissing.listImportableEmails()).length, 1);
  await dismissing.dismissCapturedEmail("e1");
  assert.equal((await dismissing.listImportableEmails())[0].status, "dismissed");
});

test("quarantined capture cannot be imported even with dataset confirmation", async () => {
  const captured: Record<string, unknown>[] = [];
  const mod = load({ parsingStatus: "quarantined" }, captured);
  await assert.rejects(mod.confirmCapturedEmail({ emailId: "e1", shareWithDataset: true }), /Quarantined/);
  await assert.rejects(mod.importCapturedEmail("e1"), /Quarantined/);
  assert.equal(captured.length, 0);
});

test("review, confirmation and dismissal require the account-private source, not a company match", async () => {
  const captured: Record<string, unknown>[] = [];
  const mod = load({}, captured, { owned: false });
  await assert.rejects(mod.importCapturedEmail("e1"), /could not be found/);
  await assert.rejects(mod.confirmCapturedEmail({ emailId: "e1", companyId: "acme", shareWithDataset: true }), /could not be found/);
  await assert.rejects(mod.dismissCapturedEmail("e1"), /could not be found/);
  assert.equal(captured.length, 0);
});

test("import API rejects missing identities and unsupported actions before any capture work", async () => {
  let calls = 0;
  const next = { NextResponse: { json: Response.json } };
  const http = loadServerModule<typeof import("../lib/competitive-intelligence/http")>("lib/competitive-intelligence/http.ts", { "next/server": next, "./types": { CiValidationError } });
  const route = loadServerModule<typeof import("../app/api/v1/competitive-intelligence/files/import/route")>("app/api/v1/competitive-intelligence/files/import/route.ts", {
    "next/server": next, "@/lib/competitive-intelligence/http": http,
    "@/lib/competitive-intelligence/types": { CiValidationError },
    "@/lib/dataset-files-import": { importCapturedEmail: async () => { calls++; }, dismissCapturedEmail: async () => { calls++; } },
  });
  for (const input of [{}, { emailId: "e1", action: "unrecognised" }]) {
    const response = await route.POST(new Request("https://test.invalid/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
});
