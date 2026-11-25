import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { findRegulations } from "../lib/competitive-intelligence/regulation-candidates";
import { researchQuery, runRegulationResearch, toResearch } from "../lib/competitive-intelligence/regulation-research";

test("security certifications are found by pattern and kept apart from regulations", () => {
  const found = findRegulations("Acme holds ISO 27001, ISO/IEC 27017 and SOC 2 Type II, and supports CSRD.");
  assert.deepEqual(found.map((entry) => [entry.name, entry.kind]).sort(), [["CSRD", "regulation"], ["ISO 27001", "certification"], ["ISO/IEC 27017", "certification"], ["SOC 2 Type II", "certification"]].sort());
});

test("research keeps a short answer and only public, citable sources", () => {
  const response = {
    answer: "ESAP is the EU single access point for company disclosures.   It is phased in from 2027.",
    results: [
      { title: "ESMA", url: "https://www.esma.europa.eu/esap" },
      { title: "Wiki", url: "https://en.wikipedia.org/wiki/ESAP" },
      { title: "Local", url: "http://localhost/x" },
      { title: "ESMA again", url: "https://www.esma.europa.eu/esap" },
    ],
  };
  assert.deepEqual(toResearch("ESAP", response), {
    slug: "esap", name: "ESAP", summary: "ESAP is the EU single access point for company disclosures. It is phased in from 2027.",
    sources: [{ title: "ESMA", url: "https://www.esma.europa.eu/esap" }],
  });
  assert.equal(toResearch("ESAP", { answer: "Something.", results: [] }), null, "an explanation with no source is not kept");
  assert.equal(toResearch("ESAP", { results: response.results }), null, "sources with no answer are not kept");
  assert.equal(toResearch("ESAP", null), null);
});

test("the query depends on what kind of name it is, and nothing is saved when the search finds nothing", async () => {
  assert.match(researchQuery("ISO 27001", "certification"), /certification/);
  assert.match(researchQuery("iXBRL", "format"), /file format/);
  assert.match(researchQuery("ESAP", "regulation"), /who must comply/);
  const saved: unknown[] = [];
  const none = await runRegulationResearch({ name: "ESAP", kind: "regulation", search: async () => null, save: async (research) => { saved.push(research); } });
  assert.deepEqual([none.status, saved.length], ["no_result", 0]);
  const queries: string[] = [];
  const done = await runRegulationResearch({
    name: "ESAP", kind: "regulation",
    search: async (query) => { queries.push(query); return { answer: "A single access point.", results: [{ title: "ESMA", url: "https://www.esma.europa.eu/esap" }] }; },
    save: async (research) => { saved.push(research); },
  });
  assert.deepEqual([done.status, saved.length, queries.length], ["researched", 1, 1]);
});

test("a researched explanation is stored with its sources and replaced by a later one", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const entities = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database).entities;
    const source = [{ title: "ESMA", url: "https://www.esma.europa.eu/esap" }];
    await entities.saveRegulationResearch({ slug: "esap", name: "ESAP", summary: "First.", sources: source }, "2026-11-25T10:00:00.000Z");
    await entities.saveRegulationResearch({ slug: "esap", name: "ESAP", summary: "Second.", sources: source }, "2026-11-25T11:00:00.000Z");
    const found = await entities.listRegulationResearch();
    assert.deepEqual([found.size, found.get("esap")?.summary, found.get("esap")?.sources, found.get("esap")?.researchedAt], [1, "Second.", source, "2026-11-25T11:00:00.000Z"]);
  } finally { await mf.dispose(); }
});

test("a researched explanation points at the other names it mentions, with long forms folded to their acronym", async () => {
  const { researchPointers } = await import("../lib/competitive-intelligence/regulation-research");
  const pointers = researchPointers(new Map([
    ["esap", { name: "ESAP", summary: "ESAP collects what the Corporate Sustainability Reporting Directive and SFDR require, as XBRL, Inline XBRL (iXBRL), PDF or XHTML, and ESAP itself, with ISO 27001 hosting." }],
    ["quiet", { name: "Quiet", summary: "Nothing named here." }],
  ]));
  assert.deepEqual([...pointers.keys()], ["esap"]);
  assert.deepEqual((pointers.get("esap") ?? []).map((pointer) => [pointer.slug, pointer.name, pointer.kind]).sort(), [
    ["csrd", "CSRD", "regulation"], ["ixbrl", "iXBRL", "format"], ["iso-27001", "ISO 27001", "certification"], ["pdf", "PDF", "format"], ["sfdr", "SFDR", "regulation"], ["xbrl", "XBRL", "format"], ["xhtml", "XHTML", "format"],
  ].sort());
});

test("a batch researches only names with no explanation yet, in order, up to the limit, and says how many wait", async () => {
  const { waitingForResearch } = await import("../lib/competitive-intelligence/regulation-research");
  const names = ["a", "b", "c", "d", "e"].map((slug) => ({ slug }));
  const result = waitingForResearch(names, new Set(["b"]), 3);
  assert.deepEqual([result.batch.map((item) => item.slug), result.remaining], [["a", "c", "d"], 1]);
  assert.deepEqual(waitingForResearch(names, new Set(["a", "b", "c", "d", "e"]), 3), { batch: [], remaining: 0 });
});
