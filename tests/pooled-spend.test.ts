import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { adminWorkspace, runInWorkspace, type Workspace, type WorkspaceEnv } from "../lib/workspace/context";
import { assertWithinMonthlyCap, readMonthlyCap, spendsPooledKeys, withMonthlyCap, MonthlyCapReachedError } from "../lib/monthly-cap";
import { clearWorkspaceKeys, loadWorkspaceKeys } from "../lib/credentials/runtime";
import { saveCredential } from "../lib/credentials/store";

const now = new Date("2026-11-15T10:00:00Z");
const MASTER = "m".repeat(40);

function fakeDb(capMicros: number | null, spentMicros: number, seen: string[] = []) {
  return {
    prepare: (sql: string) => ({
      bind: () => ({
        first: async () => {
          seen.push(sql);
          return sql.includes("FROM budgets") ? (capMicros == null ? null : { amountMicros: capMicros }) : { micros: spentMicros };
        },
      }),
    }),
  } as unknown as D1Database;
}

const member = (pooledCapUsd: number | null): Workspace => ({ ...adminWorkspace({ DB: fakeDb(null, 0) } as unknown as WorkspaceEnv), id: "friend", role: "member", pooledCapUsd });

test("only spend paid from shared keys counts towards the cap", async () => {
  const seen: string[] = [];
  await readMonthlyCap(fakeDb(10_000_000, 1_000_000, seen), now);
  assert.ok(seen.some((sql) => sql.includes("key_source = 'pooled'")));
});

test("a member's cap is the admin's allowance: lowerable by them, never raised", async () => {
  await runInWorkspace(member(5), async () => {
    assert.deepEqual(await readMonthlyCap(fakeDb(null, 2_000_000), now), { capUsd: 5, spentUsd: 2, exceeded: false, fixedByAdmin: true });
    assert.equal((await readMonthlyCap(fakeDb(1_000_000_000, 0), now)).capUsd, 5, "raising their own setting changes nothing");
    assert.equal((await readMonthlyCap(fakeDb(2_000_000, 0), now)).capUsd, 2, "lowering it works");
    assert.equal((await readMonthlyCap(fakeDb(null, 5_000_000), now)).exceeded, true);
  });
  const admin = await readMonthlyCap(fakeDb(null, 9_000_000), now);
  assert.equal(admin.capUsd, null, "the admin keeps their own budget semantics");
});

test("calls on the workspace's own keys are not stopped by the pooled cap", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const saved = { o: process.env.OPENAI_API_KEY, a: process.env.ANTHROPIC_API_KEY, g: process.env.GEMINI_API_KEY };
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    await db.prepare(await readFile("drizzle/0042_workspace_credentials.sql", "utf8")).run();
    const friend: Workspace = { ...member(5), db };
    process.env.OPENAI_API_KEY = "sk-" + "s".repeat(30);
    delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY;
    const full = fakeDb(1_000_000, 9_000_000);
    const quotas = { checkQuota: async () => ({ allowed: true as const }) };
    const ai = ["openai", "anthropic", "google"] as const;

    await loadWorkspaceKeys(friend, MASTER);
    await runInWorkspace(friend, async () => {
      assert.equal(spendsPooledKeys([...ai]), true);
      assert.equal((await withMonthlyCap(full, quotas, [...ai]).checkQuota("task_kind", "x", 0.01)).allowed, false, "shared key: capped");
      await assert.rejects(assertWithinMonthlyCap(full, now, ["openai"]), MonthlyCapReachedError);
    });

    await saveCredential(db, MASTER, "friend", "openai", "sk-" + "f".repeat(30));
    clearWorkspaceKeys("friend");
    await loadWorkspaceKeys(friend, MASTER);
    await runInWorkspace(friend, async () => {
      assert.equal(spendsPooledKeys([...ai]), false);
      assert.equal((await withMonthlyCap(full, quotas, [...ai]).checkQuota("task_kind", "x", 0.01)).allowed, true, "own key: not capped");
      await assertWithinMonthlyCap(full, now, ["openai"]);
    });
    assert.equal(spendsPooledKeys(["tavily"]), true, "no key at all keeps the cap on");
  } finally {
    for (const [name, value] of [["OPENAI_API_KEY", saved.o], ["ANTHROPIC_API_KEY", saved.a], ["GEMINI_API_KEY", saved.g]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    clearWorkspaceKeys();
    await mf.dispose();
  }
});

test("migration 0043 marks existing usage as pooled and gives members a $5 allowance", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    for (const file of (await readdir("drizzle")).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.startsWith("0019")) continue;
      for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
        if (sql.trim()) await db.prepare(sql).run();
      }
    }
    const columns = async (table: string) => ((await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string; dflt_value: string }>()).results ?? []);
    assert.equal((await columns("usage_events")).find((c) => c.name === "key_source")?.dflt_value, "'pooled'");
    assert.equal((await columns("app_users")).find((c) => c.name === "pooled_cap_usd")?.dflt_value, "5");
  } finally { await mf.dispose(); }
});
