import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReviewRecord, classifyPair, compareIncoming, existingToDismiss, incomingToDismiss, supersededEvidenceId, unresolved, type ExistingItem,
} from "../lib/dataset-files-compare";
import { refineFindingsWithAi, validateAiResults } from "../lib/dataset-files-compare-ai";
import { FileConvertError, convertFile } from "../lib/dataset-files-convert";
import { CiValidationError } from "../lib/competitive-intelligence/types";

const item = (overrides: Partial<ExistingItem> = {}): ExistingItem => ({
  id: "ev1#0", kind: "statement", text: "Acme offers the Pro plan at 49 euros per user per month for teams.", sourceTitle: "Pricing page", sourceUrl: "https://acme.example/pricing",
  evidenceIds: ["ev1"], date: null, ...overrides,
});

test("an identical sentence matches, a restated one corroborates, a partial one overlaps", () => {
  assert.equal(classifyPair(item().text, item())?.kind, "matches");
  assert.equal(classifyPair("Acme sells its Pro plan to teams for 49 euros monthly per user.", item())?.kind, "corroborates");
  assert.equal(classifyPair("Acme Pro plan teams per user can add unlimited guest users.", item())?.kind, "overlaps");
  assert.equal(classifyPair("Quarterly weather report for the northern region is stable.", item()), null);
});

test("different figures or an ended offer contradict", () => {
  assert.equal(classifyPair("Acme offers the Pro plan at 79 euros per user per month for teams.", item())?.kind, "contradicts");
  assert.equal(classifyPair("Acme discontinued the Pro plan for teams per user per month euros.", item())?.kind, "contradicts");
});

test("corroboration from the same document is not corroboration", () => {
  assert.equal(classifyPair("Acme sells its Pro plan to teams for 49 euros monthly per user.", item(), "ev1"), null);
});

test("findings put contradictions first and keep the incoming excerpt next to the existing source", () => {
  const found = compareIncoming([
    "Acme offers the Pro plan at 79 euros per user per month for teams.",
    "Acme sells its Pro plan to teams for 49 euros monthly per user.",
  ].join("\n\n"), [item()]);
  assert.equal(found[0].kind, "contradicts");
  assert.equal(found[0].existing.sourceTitle, "Pricing page");
  assert.match(found[0].incoming.text, /79 euros/);
  assert.ok(found.every((finding) => finding.by === "deterministic"));
});

test("contradictions need a decision; the record never trusts client text and applies the chosen effects", () => {
  const [finding] = compareIncoming("Acme offers the Pro plan at 79 euros per user per month for teams.", [item()]);
  assert.equal(unresolved([finding], {}).length, 1);
  assert.equal(unresolved([finding], { [finding.id]: "keep_both" }).length, 0);
  const superseding = buildReviewRecord([finding], { [finding.id]: "incoming_supersedes" }, "2026-11-02T00:00:00.000Z");
  assert.deepEqual(existingToDismiss(superseding), [{ id: "ev1#0", text: item().text }]);
  assert.deepEqual(incomingToDismiss(superseding), []);
  assert.equal(supersededEvidenceId(superseding, new Map([["statement:ev1#0", item()]])), "ev1");
  assert.equal(supersededEvidenceId(superseding, new Map([["statement:ev1#0", item({ evidenceIds: ["ev1", "ev2"] })]])), null);
  const discarded = buildReviewRecord([finding], { [finding.id]: "discard_incoming" }, "now");
  assert.equal(incomingToDismiss(discarded).length, 1);
  assert.equal(existingToDismiss(discarded).length, 0);
  assert.equal(buildReviewRecord([finding], { [finding.id]: "bogus" as never }, "now").decisions[0].resolution, "keep_both");
});

test("AI comparison is a separate router call: confidential, capped, key-checked, and failures are explicit", async () => {
  const [finding] = compareIncoming("Acme sells its Pro plan to teams for 49 euros monthly per user.", [item()]);
  const requests: Record<string, unknown>[] = [];
  const router = { execute: async (request: Record<string, unknown>) => { requests.push(request); return { status: "completed", output: { results: [{ key: finding.id, kind: "contradicts", reason: "Different plan scope." }] } }; } };
  const [refined] = await refineFindingsWithAi([finding], { router: router as never, id: () => "task" });
  assert.equal(requests[0].dataSensitivity, "confidential");
  assert.equal(requests[0].qualityTier, "economy");
  assert.equal(requests[0].maxCostUsd, 0.02);
  assert.equal(refined.kind, "contradicts");
  assert.equal(refined.by, "ai");
  assert.equal(validateAiResults({ results: [{ key: "x", kind: "matches", reason: "" }] }, new Set(["a"])), null);
  await assert.rejects(refineFindingsWithAi([finding], { router: { execute: async () => { throw new Error("down"); } } as never }), /nothing was added/);
  await assert.rejects(refineFindingsWithAi([finding], { router: { execute: async () => ({ status: "blocked" }) } as never }), (error) => error instanceof CiValidationError && /monthly cap/.test(error.message));
});

const companies = [{ id: "vico", name: "Vicosight", websiteUrl: "https://vicosight.com" }];
const note = (extra = "") => `---\nid: rn-1\nvendor: Vicosight\ntype: release\nproduct: Core\nsource_url: https://vicosight.com/release-notes/1\npublished: 2026-10-01\nlast_edited: 2026-10-02\ncontent_hash: abc${extra}\n---\n# Core 4.2\n\nAdds SAF-T export for Finnish filers.`;
const bytes = (text: string) => { const data = new TextEncoder().encode(text); return { name: "rn-1.md", size: data.length, lastModified: 0, arrayBuffer: async () => data.buffer.slice(0) as ArrayBuffer }; };

test("a release-notes .md converts into a reviewable draft with its entry, company and editable fields", async () => {
  const draft = await convertFile(bytes(note()), companies);
  assert.equal(draft.type, "md");
  assert.equal(draft.companyId, "vico");
  assert.equal(draft.title, "Core 4.2");
  assert.equal(draft.date, "2026-10-01");
  assert.equal(draft.release?.entryId, "rn-1");
  assert.equal(draft.release?.contentHash, "abc");
  assert.deepEqual(draft.fields, { documentType: "release", product: "Core", sourceUrl: "https://vicosight.com/release-notes/1" });
  assert.ok(!draft.markdown.includes("content_hash"));
});

test("a broken release-notes entry is reported with its file name, not stored as plain Markdown", async () => {
  await assert.rejects(convertFile(bytes(note().replace("content_hash: abc\n", "")), companies), (error) => error instanceof FileConvertError && /rn-1\.md.*content_hash/.test(error.message));
  const plain = await convertFile(bytes("---\ntitle: x\n---\n# Plain note\n\nAnything goes here."), companies);
  assert.equal(plain.release, undefined);
});
