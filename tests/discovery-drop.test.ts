import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { D1DiscoveryRepository } from "../lib/competitive-intelligence/discovery/repository";
import { contentKey, dropIntoWorkstream, dropKindOf, type DropDeps } from "../lib/competitive-intelligence/discovery/kit-drop";
import { matchAsset } from "../lib/competitive-intelligence/discovery/kit-flow";
import type { ChosenAsset } from "../lib/competitive-intelligence/discovery/gated-downloads-flow";
import type { KitLink } from "../lib/competitive-intelligence/discovery/kit";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const asset = (title: string, landing: string): ChosenAsset => ({ url: landing, landingUrl: landing, title, assetType: "report", gate: "form", status: "needs_manual" });

test("only an email, a PDF or a deck can be dropped", () => {
  assert.equal(dropKindOf("Your report.EML"), "eml");
  assert.equal(dropKindOf("report.pdf"), "pdf");
  assert.equal(dropKindOf("deck.pptx"), "pptx");
  assert.equal(dropKindOf("mail.msg"), null);
  assert.equal(dropKindOf("archive.zip"), null);
});

test("a file with no sender is matched to the asset whose title shares the most words", () => {
  const chosen = [asset("State of reporting 2026", "https://a.com/1"), asset("The CFO guide to automated close", "https://a.com/2")];
  assert.equal(matchAsset(chosen, { senderDomain: null, fileUrl: null, title: "CFO Guide Automated Close.pdf" }), 1);
  assert.equal(matchAsset(chosen, { senderDomain: null, fileUrl: null, title: "unrelated" }), 0);
});

test("the same bytes always have the same key", async () => {
  assert.equal(await contentKey(bytes("same")), await contentKey(bytes("same")));
  assert.notEqual(await contentKey(bytes("same")), await contentKey(bytes("other")));
});

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
  }
  await db.prepare(`INSERT INTO ci_companies (id, name, slug, category, status, website_url, product_urls_json, social_urls_json, created_at, updated_at)
    VALUES ('vico', 'Vicosight', 'vico', 'competitor', 'active', 'https://vicosight.com/', '[]', '[]', 'x', 'x')`).run();
  for (const id of ["ev-mail", "ev-mail-2", "ev-file", "ev-up"]) {
    await db.prepare(`INSERT INTO ci_evidence (id, company_id, version_number, original_url, canonical_url, title, media_type, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json, created_at)
      VALUES (?, 'vico', 1, ?, ?, 't', 'text/plain', 'x', 'c', 'c', ?, ?, '{}', 'x')`).bind(id, `u-${id}`, `u-${id}`, `h-${id}`, `n-${id}`).run();
  }
  return { mf, repository: new D1DiscoveryRepository(db) };
}

let tick = 0;
const now = () => new Date(Date.UTC(2026, 12 - 1, 1, 14, 0, tick++)).toISOString();

async function waiting(repository: D1DiscoveryRepository, chosen = [asset("State of reporting 2026", "https://vicosight.com/r/state")]) {
  const { workstream } = await repository.ensure({ companyId: "vico", lane: "gated_downloads", origin: "on_demand", now: now() });
  await repository.transition(workstream.id, "propose", { now: now(), proposal: chosen });
  return repository.transition(workstream.id, "confirm_manual", { now: now(), chosen, expectedSenderDomains: ["vicosight.com"] });
}

function deps(repository: D1DiscoveryRepository, mail: { links: KitLink[]; subject?: string }, options: { failFetch?: boolean } = {}) {
  const log = { fetched: [] as string[], closed: [] as string[], emails: 0, uploads: 0 };
  const value: DropDeps = {
    repository, now,
    saveEmail: async () => { log.emails++; return { evidenceId: "ev-mail", subject: mail.subject ?? "Your report", senderEmail: "marketing@vicosight.com", bodyText: "", links: mail.links }; },
    saveUpload: async ({ name }) => { log.uploads++; return { evidenceId: "ev-up", title: name.replace(/\.[^.]+$/, ""), senderDomain: null }; },
    saveFile: async ({ url }) => { if (options.failFetch) throw new Error("The source returned HTTP 404."); log.fetched.push(url); return { evidenceId: "ev-file" }; },
    closeAddress: async (id) => { log.closed.push(id); },
  };
  return { value, log };
}

const downloadLink: KitLink = { rawUrl: "https://go.vicosight.com/e3t/1", resolvedUrl: "https://cdn.vicosight.com/state.pdf", category: "tracking", label: "Download the report" };

test("a dropped download email is saved, its link followed, its file saved, and the lane finishes", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const { value, log } = deps(repository, { links: [downloadLink] });
    const report = await dropIntoWorkstream(value, workstream.id, { name: "Your report.eml", bytes: bytes("mail-1") });
    assert.equal(report.outcome, "saved");
    assert.equal(report.state, "done");
    assert.deepEqual(log.fetched, ["https://cdn.vicosight.com/state.pdf"]);
    assert.deepEqual(log.closed, [workstream.id]);
    assert.deepEqual((await repository.evidenceFor(workstream.id)).map((row) => row.role).sort(), ["email", "file"]);
  } finally { await mf.dispose(); }
});

test("dropping the same email twice adds it once", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository, [asset("A", "https://vicosight.com/a"), asset("B", "https://vicosight.com/b")]);
    const { value, log } = deps(repository, { links: [downloadLink] });
    const first = await dropIntoWorkstream(value, workstream.id, { name: "a.eml", bytes: bytes("same-mail") });
    const second = await dropIntoWorkstream(value, workstream.id, { name: "a-again.eml", bytes: bytes("same-mail") });
    assert.equal(first.outcome, "saved");
    assert.equal(first.state, "awaiting_file");
    assert.equal(second.outcome, "duplicate");
    assert.equal(log.emails, 1);
  } finally { await mf.dispose(); }
});

test("a confirmation email gives the link to click; a dead download link says to upload the file", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const confirm = deps(repository, { subject: "Please confirm your subscription", links: [{ rawUrl: "https://go.vicosight.com/confirm?t=1", resolvedUrl: null, category: "tracking", label: "Confirm your email" }] });
    const first = await dropIntoWorkstream(confirm.value, workstream.id, { name: "confirm.eml", bytes: bytes("confirm-mail") });
    assert.equal(first.outcome, "needs_click");
    assert.equal(first.confirmationLink?.url, "https://go.vicosight.com/confirm?t=1");
    assert.equal(first.state, "awaiting_file");

    const dead = deps(repository, { links: [downloadLink] }, { failFetch: true });
    const second = await dropIntoWorkstream(dead.value, workstream.id, { name: "report.eml", bytes: bytes("report-mail") });
    assert.equal(second.outcome, "file_failed");
    assert.match(second.message, /Upload the file yourself/);
    assert.equal((await repository.get(workstream.id))?.state, "awaiting_file");
  } finally { await mf.dispose(); }
});

test("an uploaded file fills the matching asset; with nothing waiting it is saved but not matched", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const { value } = deps(repository, { links: [] });
    const first = await dropIntoWorkstream(value, workstream.id, { name: "State of reporting 2026.pdf", bytes: bytes("pdf-1") });
    assert.equal(first.outcome, "saved");
    assert.equal(first.state, "done");
    await assert.rejects(dropIntoWorkstream(value, workstream.id, { name: "another.pdf", bytes: bytes("pdf-2") }), /not waiting for a file/);
  } finally { await mf.dispose(); }
});

test("unsupported files are refused with a way forward, and a workstream not waiting refuses drops", async () => {
  const { mf, repository } = await open();
  try {
    const workstream = await waiting(repository);
    const { value } = deps(repository, { links: [] });
    await assert.rejects(dropIntoWorkstream(value, workstream.id, { name: "mail.msg", bytes: bytes("x") }), /Save the email as \.eml/);
    await assert.rejects(dropIntoWorkstream(value, workstream.id, { name: "notes.zip", bytes: bytes("x") }), /\.eml\) or the file you downloaded/);
    const { workstream: fresh } = await repository.ensure({ companyId: "vico", lane: "release_notes", origin: "on_demand", now: now() });
    await assert.rejects(dropIntoWorkstream(value, fresh.id, { name: "a.eml", bytes: bytes("x") }), /could not be found/);
  } finally { await mf.dispose(); }
});
