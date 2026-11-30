import assert from "node:assert/strict";
import test from "node:test";
import { answerEvidenceQuestion, validateEvidenceChatOutput } from "../lib/competitive-intelligence/evidence-chat";
import { deriveStatements, evidenceIdOf, splitStatements } from "../lib/statements";

const content = [
  "# Pricing update",
  "",
  "**From:** Tangelo Marketing <marketing@tangelo-software.com>",
  "**Date:** 2026-09-01",
  "",
  "We launch a new pricing tier for growing teams this quarter. Security is included in every plan we sell.",
  "- Short.",
  "> Onboarding takes under ten minutes for every new customer team.",
  "We launch a new pricing tier for growing teams this quarter.",
].join("\n");

test("statements are sentence-level excerpts without headings, metadata or duplicates", () => {
  assert.deepEqual(splitStatements(content), [
    "We launch a new pricing tier for growing teams this quarter.",
    "Security is included in every plan we sell.",
    "Onboarding takes under ten minutes for every new customer team.",
  ].filter((text) => text.length >= 40));
});

test("each statement carries a stable id and its own themes", () => {
  const statements = deriveStatements([{ id: "ev1", companyId: "c", companyName: "Tangelo", title: "Pricing update", content }]);
  assert.equal(statements[0].id, "ev1#0");
  assert.equal(evidenceIdOf(statements[0].id), "ev1");
  assert.ok(statements[0].themes.includes("pricing"));
  assert.equal(evidenceIdOf("nohash"), null);
});

test("chat answers only with citations from the supplied statements", () => {
  const allowed = new Set(["ev1#0"]);
  assert.deepEqual(validateEvidenceChatOutput({ answer: " Tangelo added a tier. ", citations: ["ev1#0", "ev1#0"] }, allowed), { answer: "Tangelo added a tier.", citations: ["ev1#0"] });
  assert.equal(validateEvidenceChatOutput({ answer: "x", citations: ["other#1"] }, allowed), null);
  assert.equal(validateEvidenceChatOutput({ answer: "", citations: [] }, allowed), null);
});

test("an empty scope never calls the model", async () => {
  const router = { execute: async () => { throw new Error("must not be called"); } };
  const result = await answerEvidenceQuestion("Anything?", [], { router: router as never });
  assert.equal(result.status, "unresolved");
  assert.equal(result.taskId, null);
});

test("a completed model answer is returned with its citations; a bad one is unresolved", async () => {
  const statements = deriveStatements([{ id: "ev1", companyId: "c", companyName: "Tangelo", title: "Pricing update", content }]);
  const good = { execute: async () => ({ status: "completed", taskId: "t1", output: { answer: "Tangelo added a pricing tier.", citations: ["ev1#0"] } }) };
  const ok = await answerEvidenceQuestion("How does pricing differ?", statements, { router: good as never, id: () => "t1" });
  assert.deepEqual([ok.status, ok.citations, ok.taskId], ["completed", ["ev1#0"], "t1"]);
  const bad = { execute: async () => ({ status: "completed", taskId: "t2", output: { answer: "Made up", citations: ["invented#9"] } }) };
  const refused = await answerEvidenceQuestion("?", statements, { router: bad as never });
  assert.equal(refused.status, "unresolved");
  assert.deepEqual(refused.citations, []);
});

test("wrapped lines are rejoined and mail boilerplate is dropped", () => {
  const wrapped = [
    "Data governance frameworks that help mitigate liability and drive",
    "better decisions are now a board-level topic for finance teams.",
    "",
    "To view this email as a web page, click here to open it in your browser.",
    "underneath the surface there is more to say about this particular topic here.",
    "- Security is included in every plan we sell to enterprise customers.",
  ].join("\n");
  assert.deepEqual(splitStatements(wrapped), [
    "Data governance frameworks that help mitigate liability and drive better decisions are now a board-level topic for finance teams.",
    "Security is included in every plan we sell to enterprise customers.",
  ]);
});

import { allowedSearchDomains, answerRegulatorQuestion, searchOfficialChannels, validateRegulatorOutput } from "../lib/competitive-intelligence/regulator-chat";

const regulatorStatements = deriveStatements([{ id: "ev9", companyId: "esma", companyName: "ESMA", title: "Guidance", content: "The authority published new sustainability reporting guidance for listed companies this quarter." }]);

test("regulator chat: no collected data asks for a search instead of calling the model", async () => {
  const router = { execute: async () => { throw new Error("must not be called"); } };
  const result = await answerRegulatorQuestion("What changed?", { regulatorName: "ESMA", statements: [], updates: [], today: "2026-10-15" }, { router: router as never });
  assert.equal(result.status, "needs_search");
  assert.equal(result.taskId, null);
  assert.match(result.answer, /Nothing has been collected from ESMA/);
});

test("regulator chat: insufficient answers ask for a search, sufficient ones cite supplied statements only", async () => {
  const run = (output: unknown) => answerRegulatorQuestion("What changed?", { regulatorName: "ESMA", statements: regulatorStatements, updates: [], today: "2026-10-15" }, { router: { execute: async () => ({ status: "completed", taskId: "t", output }) } as never });
  assert.equal((await run({ answer: "The data does not cover the last six months.", citations: [], sufficient: false })).status, "needs_search");
  const done = await run({ answer: "New guidance was published.", citations: ["ev9#0"], sufficient: true });
  assert.deepEqual([done.status, done.citations], ["completed", ["ev9#0"]]);
  assert.equal((await run({ answer: "Invented.", citations: ["other#1"], sufficient: true })).status, "unresolved");
  assert.equal(validateRegulatorOutput({ answer: "x", citations: [] }, new Set()), null);
});

test("official-channel search is limited to the regulator's own hosts and kept as secondary evidence", async () => {
  const company = {
    id: "esma", name: "ESMA", websiteUrl: "https://www.esma.europa.eu/",
    dataSources: [{ type: "website" as const, url: "https://www.esma.europa.eu/press-news" }, { type: "linkedin" as const, url: "https://www.linkedin.com/company/esma" }],
    updateSources: [{ label: "RSS", sourceType: "rss", url: "https://feeds.esma.europa.eu/news.xml", checkedAt: "2026-10-01" }],
  };
  assert.deepEqual(allowedSearchDomains(company), ["esma.europa.eu", "linkedin.com", "feeds.esma.europa.eu"]);
  let asked: { allowedDomains?: string[]; topics?: string[] } | null = null;
  const stored: { metadata: Record<string, unknown>; companyId: string }[] = [];
  const result = await searchOfficialChannels("What changed?", company, {
    discover: async (input) => { asked = input; return { providerId: "tavily", modelId: "m", queries: ["q"], reportText: "Report\n\nCited sources\n[1] News — https://www.esma.europa.eu/n", citations: [{ url: "https://www.esma.europa.eu/n", title: "News" }] }; },
    insertEvidence: async (input) => { stored.push(input); },
  });
  assert.deepEqual(asked!.allowedDomains, ["esma.europa.eu", "linkedin.com", "feeds.esma.europa.eu"]);
  assert.deepEqual(asked!.topics, ["What changed?"]);
  assert.equal(result.status, "completed");
  assert.equal(stored[0].metadata.acquisition, "search_grounded_discovery");
  assert.equal(stored[0].metadata.evidence_tier, "secondary");
  const none = await searchOfficialChannels("?", { ...company, websiteUrl: null, dataSources: [], updateSources: [] }, { discover: async () => { throw new Error("no"); }, insertEvidence: async () => undefined });
  assert.equal(none.status, "unresolved");
});

test("a search report's semicolon-joined deadlines become one statement each", async () => {
  const { splitStatements } = await import("../lib/statements");
  const report = "Upcoming ESMA consultations include: a technical advice paper on selected KPIs under the Taxonomy Disclosures Delegated Act running from 01 July 2026 to 12 August 2026 (deadline 12 August 2026); a consultation on amendments to the Guidelines on standardised procedures and messaging protocols under the CSDR running from 26 May 2026 to 07 July 2026 (deadline 07 July 2026); and a consultation on updating the Guidelines on disclosure requirements under the Prospectus Regulation running from 09 September 2026 to 09 November 2026 (deadline 09 November 2026).";
  const statements = splitStatements(report);
  assert.equal(statements.length, 3);
  assert.ok(statements.every((text) => /deadline/.test(text)));
});
