import assert from "node:assert/strict";
import test from "node:test";
import { candidateOwnership, refinedSourceClass } from "../lib/competitive-intelligence/candidate-identity";
import { classifyDiscoverySource } from "../lib/competitive-intelligence/profile-scan";
import { regulatorUpdateTitle } from "../lib/competitive-intelligence/regulator-chat";
import { buildSourceRegister, registerNeedsAttention, type RegisterCandidate } from "../lib/competitive-intelligence/source-register";
import { convertFile } from "../lib/dataset-files-convert";
import { deriveStatements, splitStatements } from "../lib/statements";

test("only declared hosts are official; a shared name is not identity", () => {
  const declared = ["https://tangelo-software.com/", "https://www.linkedin.com/company/tangelo-software"];
  assert.equal(candidateOwnership("https://www.tangelo-software.com/solution/annual-reporting", declared), "official");
  assert.equal(candidateOwnership("https://app.tangelo-software.com/x", declared), "official");
  assert.equal(candidateOwnership("https://shop.sprouts.com/store/minneola-tangelo-each", declared), "third_party");
  assert.equal(candidateOwnership("https://www.linkedin.com/company/tangelo-software/posts", declared), "official");
  assert.equal(candidateOwnership("https://www.linkedin.com/company/jointangelo", declared), "third_party");
  assert.equal(candidateOwnership("not a url", declared), "third_party");
});

test("news and press pages are classified as such", () => {
  assert.equal(classifyDiscoverySource("https://www.lucanet.com/en/insights/company-news").sourceClass, "newsroom");
  assert.equal(classifyDiscoverySource("https://acme.com/news-releases/launch").sourceClass, "newsroom");
  assert.equal(classifyDiscoverySource("https://www.prnewswire.com/news-releases/tangelo-302374580.html").sourceClass, "press_release_service");
  assert.equal(classifyDiscoverySource("https://acme.com/release-notes").sourceClass, "release_notes");
  assert.equal(refinedSourceClass("corporate_website", "https://www.esma.europa.eu/press-news/esma-news"), "newsroom");
  assert.equal(refinedSourceClass("blog", "https://acme.com/blog/post"), "blog");
});

test("third-party candidates are marked and raise no attention", () => {
  const candidate = (id: string, url: string): RegisterCandidate => ({
    id, companyId: "c", companyName: "Acme", companyStatus: "active", requestedUrl: url, finalUrl: null,
    sourceClass: "corporate_website", accessMode: "manual_required", decision: "needs_manual_access",
    evidenceId: null, createdAt: "2026-10-01T00:00:00Z", officialUrls: ["https://acme.com"],
  });
  const rows = buildSourceRegister({ sources: [], candidates: [candidate("1", "https://acme.com/about"), candidate("2", "https://other.com/acme")] });
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.equal(byId.get("1")?.ownership, "official");
  assert.equal(byId.get("2")?.ownership, "third_party");
  assert.equal(registerNeedsAttention(byId.get("1")!), true);
  assert.equal(registerNeedsAttention(byId.get("2")!), false);
});

test("page furniture is not a Statement; repeated navigation is kept once per company", () => {
  const content = [
    "There are no suggestions because the search field is empty.",
    "1 2 What are the highlights of Lucanet 25? .................................... 1",
    "Company Profiles > Workiva Strategy and Business Model",
    "With Vicosight, you tag your report and produce the statement that the Patent and...",
    "Workiva's platform links data and narrative across every report.",
  ].join("\n\n");
  assert.deepEqual(splitStatements(content), ["Workiva's platform links data and narrative across every report."]);
  const source = (id: string, companyId: string) => ({ id, companyId, companyName: "x", title: "t", content });
  assert.equal(deriveStatements([source("a", "c1"), source("b", "c1")]).length, 1);
  assert.equal(deriveStatements([source("a", "c1"), source("b", "c2")]).length, 2);
});

test("regulator updates are titled by what was found", () => {
  const title = "Official-channel search: What changed recently?";
  assert.equal(regulatorUpdateTitle(title, "## **ESMA published revised guidelines.** More text"), "ESMA published revised guidelines.");
  assert.equal(regulatorUpdateTitle(title, null), "What changed recently?");
  assert.equal(regulatorUpdateTitle("EFRAG update", "anything"), "EFRAG update");
});

test("Markdown files convert with their heading as title", async () => {
  const body = new TextEncoder().encode("---\nid: 1\n---\n# Launch notes\n\nAcme adds a new tagger.\n");
  const draft = await convertFile({ name: "notes.md", size: body.byteLength, arrayBuffer: async () => body.buffer as ArrayBuffer }, []);
  assert.equal(draft.type, "md");
  assert.equal(draft.title, "Launch notes");
  assert.ok(draft.markdown.startsWith("# Launch notes"));
  await assert.rejects(convertFile({ name: "e.md", size: 0, arrayBuffer: async () => new ArrayBuffer(0) }, []), /empty/);
});
