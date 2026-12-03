import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { buildCascadeDelete, evidenceActiveSql, isArchiveAction, isArchiveEntity } from "../lib/competitive-intelligence/archive";
import { loadServerModule } from "./helpers/server-module";

test("archive vocabulary is closed", () => {
  assert.ok(isArchiveEntity("statement") && !isArchiveEntity("persona"));
  assert.ok(isArchiveAction("delete") && !isArchiveAction("purge"));
  assert.match(evidenceActiveSql("x"), /aw\.evidence_id = x\.id/);
});

test("cascade delete removes children first, nulls self references and rejects unsafe ids", () => {
  const fks = [
    { child: "ev", column: "prev", parent: "ev", parentColumn: "id" },
    { child: "run", column: "ev_id", parent: "ev", parentColumn: "id" },
    { child: "step", column: "run_id", parent: "run", parentColumn: "id" },
  ];
  const sql = buildCascadeDelete(fks, "ev", ["a1"]);
  assert.ok(sql.indexOf("DELETE FROM step WHERE run_id IN (SELECT id FROM run WHERE ev_id IN (SELECT id FROM ev WHERE id IN ('a1')))") < sql.indexOf("DELETE FROM run WHERE ev_id IN (SELECT id FROM ev WHERE id IN ('a1'))"));
  assert.equal(sql.at(-1), "DELETE FROM ev WHERE id IN ('a1')");
  assert.ok(sql[0].startsWith("UPDATE ev SET prev = NULL"));
  assert.throws(() => buildCascadeDelete(fks, "ev", ["a'; DROP TABLE ev;--"]), /Unsafe id/);
});

const same = (actual: unknown[], expected: unknown[]) => assert.equal(actual.join("|"), expected.join("|"));

// Real D1 (Miniflare) with the released migrations: the rule must hold in SQL, not just in TypeScript.
async function openRepository() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
    // 0019 seeds personas in one oversized statement; the CI schema does not depend on it.
    if (file.startsWith("0019")) continue;
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
    "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
  );
  return { mf, db, repository: new D1CompetitiveIntelligenceRepository(db as unknown as D1Database) };
}

async function seed(db: Awaited<ReturnType<typeof openRepository>>["db"]) {
  const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
  await run("INSERT INTO ci_companies (id, name, slug) VALUES ('co', 'Acme', 'acme')");
  for (const id of ["ev1", "ev2"]) {
    await run(`INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
      VALUES (?, 'co', ?, '2026-10-01', 'c', 'Acme launched a brand new pricing plan for enterprise customers today.', ?, ?)`, id, `Title ${id}`, `h${id}`, `n${id}`);
  }
  await run("INSERT INTO ci_evidence_labels (evidence_id, label, created_at) VALUES ('ev1', 'Pricing', '2026-10-01')");
  await run("INSERT INTO ci_processing_runs (id, evidence_id, pipeline_version, status, started_at) VALUES ('pr1', 'ev1', 'v', 'completed', '2026-10-01')");
  await run(`INSERT INTO ci_analyses (id, company_id, evidence_id, status, instruction_version, schema_version, analysis_version, generated_at)
    VALUES ('an1', 'co', 'ev1', 'completed', 'i', 's', 'a', '2026-10-01')`);
  await run(`INSERT INTO ci_insights (id, company_id, analysis_id, title, summary, strategic_importance, relevance, confidence, novelty, recency, evidence_quality, final_score, ranking_policy_version, rationale, generated_at)
    VALUES ('in1', 'co', 'an1', 'Pricing move', 's', 1, 1, 1, 1, 1, 1, 50, 'p', 'r', '2026-10-01')`);
  await run("INSERT INTO ci_insight_evidence (insight_id, evidence_id, excerpt, claim) VALUES ('in1', 'ev1', 'x', 'c')");
  await run(`INSERT INTO ci_briefs (id, company_id, title, content_markdown, analysis_version, instruction_version, schema_version, generated_at)
    VALUES ('br1', 'co', 'Brief', 'md', 'a', 'i', 's', '2026-10-01')`);
}

test("archived evidence, insights and briefs are excluded from analysis reads and restore cleanly", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seed(db);
    const evidenceIds = async (options = {}) => (await repository.listEvidence(options)).map((item) => item.id).sort();
    same(await evidenceIds(), ["ev1", "ev2"]);

    await repository.archiveEntity("evidence", "ev1", "2026-10-02");
    same(await evidenceIds(), ["ev2"]);
    same(await evidenceIds({ archivedOnly: true }), ["ev1"]);
    same((await repository.listStatementSources()).map((source) => source.id), ["ev2"]);
    same((await repository.listDatasetFiles()).map((file) => file.id), ["ev2"]);
    assert.equal((await repository.listInsights()).length, 0, "insights of archived evidence leave analysis");
    assert.equal((await repository.getDashboard()).evidenceCount, 1);

    await repository.restoreEntity("evidence", "ev1", "2026-10-03");
    same(await evidenceIds(), ["ev1", "ev2"]);
    assert.equal((await repository.listInsights()).length, 1);

    await repository.archiveEntity("insight", "in1", "2026-10-02");
    assert.equal((await repository.listInsights()).length, 0);
    await repository.archiveEntity("brief", "br1", "2026-10-02");
    assert.equal((await repository.listBriefs()).length, 0);
    same((await repository.listArchived("brief")).map((item) => item.id), ["br1"]);
    await repository.restoreEntity("brief", "br1", "2026-10-03");
    assert.equal((await repository.listBriefs()).length, 1);

    // Regulator triage keeps working, and "archived" routes to the shared archive instead.
    await repository.setEvidenceReviewState({ evidenceId: "ev2", reviewStatus: "assessed", now: "2026-10-04" });
    await repository.archiveEntity("evidence", "ev2", "2026-10-05");
    same((await repository.listArchived("evidence")).map((item) => item.id), ["ev2"]);
    same((await repository.listGovernanceUpdates()).map((item) => item.evidenceId), []);
    await repository.restoreEntity("evidence", "ev2", "2026-10-06");
    const state = await db.prepare("SELECT review_status AS s FROM ci_evidence_workflow_state WHERE evidence_id = 'ev2'").first<{ s: string }>();
    assert.equal(state?.s, "assessed", "restore leaves the triage status untouched");
  } finally {
    await mf.dispose();
  }
});

test("statements dismissed or deleted never come back; only archived items can be permanently deleted", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seed(db);
    await repository.archiveEntity("statement", "ev1#0", "2026-10-02", { text: "Acme launched a brand new pricing plan." });
    same([...await repository.listDismissedStatementIds(["ev1", "ev2"])], ["ev1#0"]);
    assert.equal((await repository.listArchived("statement"))[0].title, "Acme launched a brand new pricing plan.");
    await repository.restoreEntity("statement", "ev1#0", "2026-10-03");
    assert.equal((await repository.listDismissedStatementIds(["ev1"])).size, 0);

    await repository.archiveEntity("statement", "ev1#1", "2026-10-02");
    await repository.deleteArchivedEntity("statement", "ev1#1", "2026-10-03");
    assert.equal((await repository.listArchived("statement")).length, 0);
    same([...await repository.listDismissedStatementIds(["ev1"])], ["ev1#1"]);

    await assert.rejects(repository.deleteArchivedEntity("evidence", "ev2", "2026-10-04"), /Only archived items/);
    await assert.rejects(db.prepare("DELETE FROM ci_evidence WHERE id = 'ev2'").run(), /immutable/, "evidence stays immutable outside the purge path");
  } finally {
    await mf.dispose();
  }
});

test("permanent delete removes an evidence item and everything that references it", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seed(db);
    await repository.archiveEntity("statement", "ev1#0", "2026-10-02", { text: "x" });
    await repository.archiveEntity("evidence", "ev1", "2026-10-02");
    await repository.deleteArchivedEntity("evidence", "ev1", "2026-10-03");
    const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())?.n;
    assert.equal(await count("SELECT COUNT(*) AS n FROM ci_evidence WHERE id = 'ev1'"), 0);
    for (const table of ["ci_evidence_labels", "ci_processing_runs", "ci_analyses", "ci_insight_evidence", "ci_statement_dismissals", "ci_evidence_workflow_state"]) {
      assert.equal(await count(`SELECT COUNT(*) AS n FROM ${table} WHERE evidence_id = 'ev1'`), 0, table);
    }
    assert.equal(await count("SELECT COUNT(*) AS n FROM ci_insights WHERE id = 'in1'"), 0, "insights derived from the item go with it");
    assert.equal(await count("SELECT COUNT(*) AS n FROM ci_evidence WHERE id = 'ev2'"), 1, "unrelated evidence is untouched");
    assert.equal(await count("SELECT COUNT(*) AS n FROM ci_evidence_archive WHERE evidence_id = 'ev1'"), 0, "the archive row goes with the evidence");
  } finally {
    await mf.dispose();
  }
});

test("permanent delete of an archived company removes its whole graph", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seed(db);
    await db.prepare("INSERT INTO ci_companies (id, name, slug) VALUES ('other', 'Other', 'other')").run();
    await assert.rejects(repository.deleteArchivedEntity("company", "co", "2026-10-02"), /Only archived items/);
    await repository.archiveEntity("company", "co", "2026-10-02");
    same((await repository.listArchived("company")).map((item) => item.id), ["co"]);
    await repository.deleteArchivedEntity("company", "co", "2026-10-03");
    const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
    for (const table of ["ci_evidence", "ci_insights", "ci_briefs", "ci_analyses", "ci_evidence_labels"]) assert.equal(await count(table), 0, table);
    assert.equal(await count("ci_companies"), 1, "other companies are untouched");
  } finally {
    await mf.dispose();
  }
});

test("archived evidence is flagged on read and the statements helper drops dismissed ones", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    await seed(db);
    assert.equal((await repository.getEvidence("ev1"))?.archivedAt ?? null, null);
    await repository.archiveEntity("evidence", "ev1", "2026-10-02");
    assert.ok((await repository.getEvidence("ev1"))?.archivedAt);
    await repository.archiveEntity("insight", "in1", "2026-10-02");
    const { withoutDismissed } = await import("../lib/statements");
    const statement = (id: string) => ({ id, evidenceId: "ev1", companyId: "co", companyName: "Acme", sourceTitle: "t", text: "x", key: id, themes: [] });
    assert.equal(withoutDismissed([statement("ev1#0"), statement("ev1#1")], new Set(["ev1#0"])).map((item) => item.id).join(), "ev1#1");
  } finally {
    await mf.dispose();
  }
});

test("the Archive view offers Restore and a confirmed permanent delete", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { ArchiveSection } = loadServerModule<typeof import("../components/rail/archive-controls")>(
    "components/rail/archive-controls.tsx",
    { "next/navigation": { useRouter: () => ({ refresh() {} }) } },
  );
  const html = renderToStaticMarkup(createElement(ArchiveSection, {
    entity: "evidence",
    items: [{ entity: "evidence", id: "ev1", title: "Pricing page", companyName: "Acme", archivedAt: "2026-10-02T10:00:00Z" }],
  }));
  assert.match(html, /Archived evidence items are left out of analysis/);
  assert.match(html, /Restore/);
  assert.match(html, /Delete permanently…/);
  assert.match(html, /Delete this evidence item permanently\?/);
  assert.match(html, /This cannot be undone/);
  assert.equal(renderToStaticMarkup(createElement(ArchiveSection, { entity: "brief", items: [] })), "", "an empty archive renders nothing");
});

test("the review dialog cannot be closed by a stray click: backdrop is inert, Esc and × ask first", async () => {
  const [modal, workbench] = await Promise.all([readFile("components/rail/interactive.tsx", "utf8"), readFile("components/rail/files-workbench.tsx", "utf8")]);
  assert.match(modal, /event\.target === ref\.current && !onRequestClose/, "backdrop click closes only unguarded dialogs");
  assert.match(modal, /onCancel=\{\(event\) => \{ event\.preventDefault\(\); \(onRequestClose \?\? onClose\)\(\); \}\}/, "native cancel goes through the close guard");
  assert.match(modal, /event\.key === "Escape"[\s\S]*?event\.preventDefault\(\)[\s\S]*?\(onRequestClose \?\? onClose\)\(\)/, "Esc is intercepted and uses the same guard");
  assert.match(modal, /onClick=\{onRequestClose \?\? onClose\}/, "× goes through the guard");
  assert.match(workbench, /onRequestClose=\{\(\) => setLeaving\(true\)\}/);
  assert.match(workbench, /Discard this review\?/);
  assert.match(workbench, /Keep editing/);
  assert.match(workbench, /Discard and close/);
});

test("the file preview opens on Source (Markdown when no original is kept) with tabs ordered Source, Markdown, Metadata", async () => {
  const workbench = await readFile("components/rail/files-workbench.tsx", "utf8");
  assert.match(workbench, /\(\["Source", "Markdown", "Metadata"\] as const\)/);
  assert.match(workbench, /chosenTab \?\? \(hasSource \? "Source" : "Markdown"\)/);
  assert.match(workbench, /setActive\(id\);\n    setUrlParam\("file", id\);\n    if \(id !== active\) \{ setTab\(null\); setUrlParam\("preview", null\); \}/, "opening a different file resets its preview; reopening the current file preserves its restored tab");
});

test("regulator updates leave out profile-scan discovery reports but keep real updates and asked-for searches", async () => {
  const { mf, db, repository } = await openRepository();
  try {
    const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
    await run("INSERT INTO ci_companies (id, name, slug, category) VALUES ('reg', 'ESMA', 'esma', 'industry_governance')");
    const add = (id: string, metadata: object) => run(
      `INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json)
       VALUES (?, 'reg', ?, '2026-10-01', 'c', 'c', ?, ?, ?)`, id, `Title ${id}`, `h${id}`, `n${id}`, JSON.stringify(metadata));
    await add("scan-discovery", { acquisition: "search_grounded_discovery", company_profile_scan_id: "s1" });
    await add("asked-search", { acquisition: "search_grounded_discovery", asked_in: "regulator_highlights" });
    await add("real-update", { acquisition: "public_source" });
    await run("INSERT INTO ci_evidence (id, company_id, title, retrieved_at, original_content, normalized_content, original_hash, normalized_hash, metadata_json) VALUES ('plain', 'reg', 'Plain', '2026-10-01', 'c', 'c', 'hp', 'np', 'not json')");
    same((await repository.listGovernanceUpdates()).map((item) => item.evidenceId).sort(), ["asked-search", "plain", "real-update"]);
  } finally {
    await mf.dispose();
  }
});
