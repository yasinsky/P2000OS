import assert from "node:assert/strict";
import test from "node:test";
import { consumptionCsv, getUserConsumption } from "../lib/user-consumption";
import type { Workspace, WorkspaceEnv } from "../lib/workspace/context";

function fakeDb(handlers: { users?: unknown[]; usage?: unknown[]; runs?: unknown; fail?: boolean }) {
  return {
    prepare(sql: string) {
      return {
        bind() { return this; },
        async all() {
          if (handlers.fail) throw new Error("boom");
          return { results: sql.includes("app_users") ? handlers.users ?? [] : handlers.usage ?? [] };
        },
        async first() { if (handlers.fail) throw new Error("boom"); return handlers.runs ?? { runs: 0, withFallback: 0 }; },
      };
    },
  } as unknown as D1Database;
}

const period = { start: new Date("2026-11-01T00:00:00Z"), endExclusive: new Date("2026-12-01T00:00:00Z") };

test("per-user consumption reads each workspace database, separates pooled from own-key spend, and sorts", async () => {
  const admin = fakeDb({
    users: [
      { email: "admin@x.test", role: "admin", workspaceId: "admin", displayName: null, disabledAt: null, pooledCapUsd: null },
      { email: "=bad@x.test", role: "member", workspaceId: "friend", displayName: "Fri,end", disabledAt: null, pooledCapUsd: 5 },
      { email: "gone@x.test", role: "member", workspaceId: "gone", displayName: null, disabledAt: null, pooledCapUsd: 5 },
    ],
    usage: [{ keySource: "pooled", calls: 2, failed: 0, tokens: 10, micros: 1_000_000 }],
  });
  const friend = fakeDb({
    usage: [
      { keySource: "pooled", calls: 3, failed: 1, tokens: 300, micros: 2_500_000 },
      { keySource: "own", calls: 1, failed: 0, tokens: 50, micros: 500_000 },
    ],
    runs: { runs: 4, withFallback: 1 },
  });
  const env = { DB: admin, DB_FRIEND: friend } as unknown as WorkspaceEnv;
  const rows = await getUserConsumption({ db: admin } as Workspace, env, period, "spend");
  assert.deepEqual(rows.map((r) => r.email), ["=bad@x.test", "admin@x.test", "gone@x.test"]);
  const f = rows[0];
  assert.equal(f.pooledSpendUsd, 2.5);
  assert.equal(f.ownKeySpendUsd, 0.5);
  assert.equal(f.failedCalls, 1);
  assert.equal(f.tasksWithFallback, 1);
  assert.equal(f.allowanceUsd, 5);
  assert.match(rows[2].error ?? "", /No database is bound/);
  const csv = consumptionCsv(rows);
  assert.match(csv, /^email,name,/);
  assert.ok(csv.includes(`"'=bad@x.test","Fri,end"`) || csv.includes(`'=bad@x.test,"Fri,end"`), "formula-looking cells are neutralised and commas quoted");
});

test("a workspace that cannot be read is flagged, not shown as zero spend", async () => {
  const admin = fakeDb({ users: [{ email: "m@x.test", role: "member", workspaceId: "m", displayName: null, disabledAt: null, pooledCapUsd: 5 }] });
  const env = { DB: admin, DB_M: fakeDb({ fail: true }) } as unknown as WorkspaceEnv;
  const [row] = await getUserConsumption({ db: admin } as Workspace, env, period);
  assert.equal(row.error, "boom");
});
