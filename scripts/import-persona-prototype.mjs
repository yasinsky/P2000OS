// Repeatable, local-only conversion. This never connects to a database.
// Source remains untouched; INSERT OR IGNORE preserves any subsequent edits.
import { readFileSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const context = { window: {} };
for (const name of ["personas", "generated_sources"]) {
  runInNewContext(readFileSync(new URL(`../gitignore/Personas/data/${name}.js`, import.meta.url), "utf8"), context);
}
const seed = context.window.PERSONA_SEED;
const now = "2026-06-23T00:00:00.000Z";
const personas = seed.personas.map((p) => ({
  id: p.id, title: p.title.replace(/^Persona \d+ - /, ""), roleGroup: p.roleGroup,
  summary: p.summary, roleInBuyingProcess: p.roleInBuyingProcess,
  primaryPainPoint: p.primaryPainPoint, primaryValueAngle: p.primaryValueAngle,
  stakeholders: p.stakeholders, icp: p.icp, purchaseCycle: p.purchaseCycle,
  hypothesis: ["sustainability-lead", "report-production-lead"].includes(p.id),
  blocks: p.blocks, proposals: p.updateHistory.map((u) => {
    const block = p.blocks.find((b) => b.id === u.blockId);
    return { id: u.id, blockId: u.blockId, category: block.category, title: block.title,
      before: block.content, after: u.after, source: block.sources[0], confidence: "medium",
      kind: "conflict", status: "pending", createdAt: now, decidedAt: null };
  }), revision: 1, createdAt: now, updatedAt: now,
}));
const sources = [...seed.markdownSources, ...context.window.GENERATED_MARKDOWN_SOURCES].map((s) => ({
  id: s.id, title: s.title, sourceFile: s.sourceFile, sourceType: s.sourceType,
  relatedPersonas: s.relatedPersonas, region: s.region, marketVertical: s.marketVertical,
  confidence: s.confidence, processedAt: s.processedAt,
  content: readFileSync(new URL(`../gitignore/Personas/${s.markdownPath}`, import.meta.url), "utf8"),
}));
const quote = (s) => `'${String(s).replaceAll("'", "''")}'`;
const sql = [
  "-- Imported from the user-supplied Personas prototype. No external processing.",
  ...personas.map((p) => `INSERT OR IGNORE INTO persona_profiles (id, profile_json, revision, created_at, updated_at) VALUES (${quote(p.id)}, ${quote(JSON.stringify(p))}, 1, ${quote(now)}, ${quote(now)});`),
  ...sources.map((s) => `INSERT OR IGNORE INTO persona_sources (id, document_json) VALUES (${quote(s.id)}, ${quote(JSON.stringify(s))});`),
].join("\n");
writeFileSync(new URL("../drizzle/0019_persona_baseline.sql", import.meta.url), `${sql}\n`);
console.log(`Converted ${personas.length} personas and ${sources.length} full source documents.`);
