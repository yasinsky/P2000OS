import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { detectPageDocuments, documentFailure, withStoredState } from "../lib/competitive-intelligence/page-documents";

const PAGE = "https://acme.example/customers/globex";
const html = `<html><body><main><h1>Globex story</h1>
  <a href="/files/globex-story.pdf">Download case study</a>
  <a href="/resources/ebooks/finance-guide">Get the guide</a>
  <a href="/pricing">Pricing</a><a href="/careers">Jobs</a>
  <a href="https://other.example/page">Elsewhere</a></main></body></html>`;

test("a page's document links are found: a direct PDF is a file, a button to a page is a landing link, navigation is ignored", () => {
  const found = detectPageDocuments(html, PAGE);
  assert.deepEqual(found.map((item) => [item.url, item.kind]), [
    ["https://acme.example/files/globex-story.pdf", "file"],
    ["https://acme.example/resources/ebooks/finance-guide", "landing"],
  ]);
  assert.equal(found[0].assetLabel, "Customer case");
  assert.deepEqual(detectPageDocuments("", PAGE), []);
});

test("a document whose address is already stored points at that evidence instead of being captured again", () => {
  const documents = detectPageDocuments(html, PAGE);
  const marked = withStoredState(documents, new Map([["https://acme.example/files/globex-story.pdf/", "ev-existing"], [PAGE, "ev-page"]]), "ev-page");
  assert.deepEqual(marked.map((item) => item.state), ["captured", "available"]);
  assert.equal(marked[0].state === "captured" && marked[0].evidenceId, "ev-existing");
  assert.equal(withStoredState(documents, new Map([[documents[0].url, "ev-page"]]), "ev-page")[0].state, "available", "the page itself is not its own document");
});

test("failures say what happened and what to do next", () => {
  assert.match(documentFailure(Object.assign(new Error("x"), { code: "AUTHENTICATION_REQUIRED" })).message, /sign-in or does not allow automated access.*add it in Files/);
  assert.equal(documentFailure(Object.assign(new Error("x"), { code: "AUTHENTICATION_REQUIRED" })).blocked, true);
  assert.match(documentFailure(new Error("The link did not lead to a PDF file.")).message, /did not lead to a PDF.*add it in Files/);
  assert.match(documentFailure(new Error("The file is larger than 8 MB.")).message, /larger than 8 MB/);
  assert.match(documentFailure(new Error("boom")).message, /Nothing was saved/);
});

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
  const repository = new D1CompetitiveIntelligenceRepository(db);
  await db.prepare("INSERT INTO ci_companies (id, name, slug, category, website_url, product_urls_json, social_urls_json) VALUES ('acme', 'Acme', 'acme', 'competitor', 'https://acme.example/', '[]', '[]')").run();
  await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, title, original_url, canonical_url, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
    VALUES ('ev-page', 'acme', 1, 'Globex story', ?, ?, 'text/html', '2026-12-01T00:00:00.000Z', ?, 'Globex story', 'h1', 'n1')`).bind(PAGE, PAGE, html).run();
  const saves: Array<Record<string, unknown>> = [];
  let behaviour: "ok" | "duplicate" | "blocked" | "notpdf" = "ok";
  const saveFileFromUrl = async (input: Record<string, unknown>) => {
    saves.push(input);
    if (behaviour === "blocked") throw Object.assign(new Error("blocked"), { code: "AUTHENTICATION_REQUIRED" });
    if (behaviour === "notpdf") throw new Error("The link did not lead to a PDF file.");
    const evidenceId = `ev-new-${saves.length}`;
    await db.prepare("INSERT INTO ci_evidence (id, company_id, version_number, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash) VALUES (?, 'acme', 1, 'Saved PDF', 'text/plain', '2026-12-04T00:00:00.000Z', 'x', 'x', ?, ?)").bind(evidenceId, `h-${evidenceId}`, `n-${evidenceId}`).run();
    return { evidenceId, duplicateOfId: behaviour === "duplicate" ? "ev-other" : null };
  };
  const documents = loadServerModule<typeof import("../lib/competitive-intelligence/page-documents-server")>("lib/competitive-intelligence/page-documents-server.ts", {
    "./repository": { getCiRepository: () => repository },
    "./discovery/gated-downloads-wiring": { saveFileFromUrl },
  });
  return { mf, db, module: documents, saves, set: (value: typeof behaviour) => { behaviour = value; } };
}
const REQ = "88888888-8888-4888-8888-888888888888";
const FILE = "https://acme.example/files/globex-story.pdf";

test("capturing a detected PDF saves it once with its parent page as provenance, and a replay reads the saved outcome", async () => {
  const f = await open();
  try {
    const listed = await f.module.listPageDocuments("ev-page");
    assert.deepEqual(listed.documents.map((item) => [item.kind, item.state]), [["file", "available"], ["landing", "available"]]);
    assert.equal((await f.module.documentCaptureResult("ev-page", FILE, REQ)).status, "not_started");
    const first = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: REQ });
    assert.deepEqual([first.status, first.evidenceId], ["captured", "ev-new-1"]);
    assert.match(first.message, /was captured as evidence/);
    assert.deepEqual(JSON.parse(JSON.stringify(f.saves[0].provenance)), { parentEvidenceId: "ev-page", foundOn: PAGE, linkText: "Download case study" });
    const replay = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: REQ });
    assert.deepEqual([replay.status, replay.evidenceId, replay.operationId], ["captured", "ev-new-1", first.operationId]);
    assert.equal(f.saves.length, 1, "a replay never fetches again");
    const read = await f.module.documentCaptureResult("ev-page", FILE, REQ);
    assert.deepEqual([read.status, read.evidenceId], ["captured", "ev-new-1"]);
    assert.equal((await f.module.documentCaptureResult("ev-page", "https://acme.example/other.pdf", REQ)).status, "not_started", "a request belongs to one document");
  } finally {
    await f.mf.dispose();
  }
});

test("only a link found on the page can be captured; a landing page and an already stored file are refused or pointed at", async () => {
  const f = await open();
  try {
    await assert.rejects(f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: "https://evil.example/x.pdf", requestId: REQ }), /not found on this page/);
    await assert.rejects(f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: "https://acme.example/resources/ebooks/finance-guide", requestId: REQ }), /may ask for a sign-up form/);
    await f.db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, title, original_url, canonical_url, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES ('ev-have', 'acme', 1, 'Globex PDF', ?, ?, 'text/plain', '2026-12-01T00:00:00.000Z', 'x', 'x', 'h2', 'n2')`).bind(FILE, FILE).run();
    const have = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: REQ });
    assert.deepEqual([have.status, have.evidenceId], ["already_captured", "ev-have"]);
    assert.equal(f.saves.length, 0, "nothing was fetched");
    assert.equal((await f.module.listPageDocuments("ev-page")).documents[0].state, "captured");
  } finally {
    await f.mf.dispose();
  }
});

test("a blocked or non-PDF link fails with a next step and no evidence; a text-identical file is saved and flagged as a duplicate", async () => {
  const f = await open();
  try {
    f.set("blocked");
    const blocked = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: REQ });
    assert.equal(blocked.status, "blocked");
    assert.match(blocked.message, /Download it yourself and add it in Files/);
    assert.equal((await f.module.documentCaptureResult("ev-page", FILE, REQ)).status, "blocked", "the failure survives a reload");
    f.set("notpdf");
    const notPdf = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: "99999999-9999-4999-8999-999999999999" });
    assert.equal(notPdf.status, "failed");
    assert.match(notPdf.message, /did not lead to a PDF/);
    f.set("duplicate");
    const dup = await f.module.captureLinkedDocument({ parentEvidenceId: "ev-page", url: FILE, requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    assert.deepEqual([dup.status, dup.duplicate], ["captured", true]);
    assert.match(dup.message, /linked as a duplicate/);
  } finally {
    await f.mf.dispose();
  }
});

test("stored addresses are looked up for the detected links only, with or without a trailing slash", async () => {
  const f = await open();
  try {
    const repository = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>("lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } });
    const repo = new repository.D1CompetitiveIntelligenceRepository(f.db);
    await f.db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, title, original_url, canonical_url, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES ('ev-a', 'acme', 1, 'A', 'https://acme.example/files/a.pdf/', 'https://acme.example/files/a.pdf/', 'text/plain', '2026-12-01T00:00:00.000Z', 'x', 'x', 'ha', 'na'),
             ('ev-b', 'acme', 1, 'B', 'https://acme.example/files/b.pdf', 'https://acme.example/files/b.pdf', 'text/plain', '2026-12-01T00:00:00.000Z', 'y', 'y', 'hb', 'nb')`).run();
    const some = await repo.storedEvidenceIdsByUrl("acme", ["https://acme.example/files/a.pdf"]);
    assert.deepEqual([...some.values()].sort(), ["ev-a"], "only the asked-about address is read, and the slash variant matches");
    assert.equal((await repo.storedEvidenceIdsByUrl("acme", [])).size, 0);
    assert.ok((await repo.storedEvidenceIdsByUrl("acme")).size >= 2, "without addresses it still returns every stored one");
  } finally {
    await f.mf.dispose();
  }
});
