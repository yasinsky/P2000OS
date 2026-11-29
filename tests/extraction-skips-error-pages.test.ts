import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { loadServerModule } from "./helpers/server-module";
import { USABLE_LABEL } from "../lib/competitive-intelligence/capture-quality";

const stubs = { "cloudflare:workers": { env: {} } };

test("signal and event extraction never read captured error pages, unless a person marked them usable", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) if (sql.trim()) await db.prepare(sql).run();
    }
    const run = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
    await run("INSERT INTO ci_companies (id, name, slug) VALUES ('co', 'Acme', 'acme')");
    const evidence = (id: string, title: string, content: string) => run(
      `INSERT INTO ci_evidence (id, company_id, title, canonical_url, retrieved_at, original_content, normalized_content, original_hash, normalized_hash)
       VALUES (?, 'co', ?, ?, '2026-10-01', 'c', ?, ?, ?)`, id, title, `https://acme.test/${id}`, content, `h${id}`, `n${id}`);
    await evidence("real", "Pricing and plans", "Acme launched a new pricing plan for enterprise customers. ".repeat(60));
    await evidence("gone", "404 | Acme", "Sorry, we could not find that page.");
    await evidence("fixed", "404 | Acme", "Sorry, we could not find that page.");
    await run("INSERT INTO ci_evidence_labels (evidence_id, label, created_at) VALUES ('fixed', ?, '2026-10-01')", USABLE_LABEL);

    const { D1SignalRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/signals-repository")>("lib/competitive-intelligence/signals-repository.ts", stubs);
    const signals = await new D1SignalRepository(db as unknown as D1Database, {} as never).listSignalEvidence("co", 10);
    assert.deepEqual(signals.map((item) => item.id).sort(), ["fixed", "real"]);

    const { listEvidenceForEvents } = loadServerModule<typeof import("../lib/competitive-intelligence/events-repository")>("lib/competitive-intelligence/events-repository.ts", stubs);
    const events = await listEvidenceForEvents(db as unknown as D1Database, "co");
    assert.deepEqual(events.map((item) => item.id).sort(), ["fixed", "real"]);
  } finally {
    await mf.dispose();
  }
});
