import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { listSeen, markSeen, userKeyOf } from "../lib/competitive-intelligence/change-seen";

async function open() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await db.prepare(await readFile("drizzle/0073_change_seen.sql", "utf8").then((sql) => sql.split("\n").filter((line) => !line.startsWith("--")).join("\n"))).run();
  return { mf, db };
}
const now = new Date("2026-12-04T10:00:00.000Z");

test("a marker is per person and per organisation, only moves forward, and never passes the present", async () => {
  const { mf, db } = await open();
  try {
    assert.equal(userKeyOf("  Dimmi@Example.COM "), "dimmi@example.com");
    assert.equal(userKeyOf(null), "local");
    assert.equal(userKeyOf(""), "local");
    assert.equal((await listSeen(db, "a@x.com", ["c1", "c2"])).size, 0, "nothing is tracked until a person marks it");
    assert.equal(await markSeen(db, "a@x.com", ["c1"], "2026-12-03T00:00:00.000Z", now), "2026-12-03T00:00:00.000Z");
    await markSeen(db, "b@x.com", ["c1", "c2"], "2026-11-01T00:00:00.000Z", now);
    assert.equal((await listSeen(db, "a@x.com", ["c1", "c2"])).get("c1"), "2026-12-03T00:00:00.000Z");
    assert.equal((await listSeen(db, "a@x.com", ["c1", "c2"])).has("c2"), false, "another organisation is untouched");
    assert.equal((await listSeen(db, "b@x.com", ["c1"])).get("c1"), "2026-11-01T00:00:00.000Z", "two people keep separate states");
    // A stale tab cannot move the marker backwards.
    await markSeen(db, "a@x.com", ["c1"], "2026-11-15T00:00:00.000Z", now);
    assert.equal((await listSeen(db, "a@x.com", ["c1"])).get("c1"), "2026-12-03T00:00:00.000Z");
    // The future is clamped to now.
    assert.equal(await markSeen(db, "a@x.com", ["c1"], "2027-06-01T00:00:00.000Z", now), now.toISOString());
    assert.equal((await listSeen(db, "a@x.com", ["c1"])).get("c1"), now.toISOString());
    await assert.rejects(markSeen(db, "a@x.com", ["c1"], "not a date", now), /ISO timestamp/);
  } finally {
    await mf.dispose();
  }
});

test("migration 0073 is wired into the local setup and numbered after main", async () => {
  const setup = await readFile("scripts/setup-local-d1.mjs", "utf8");
  assert.match(setup, /drizzle\/0073_change_seen\.sql/);
  assert.match(setup, /"0073_change_seen\.sql": \["ci_change_seen", "seen_through"\]/);
  assert.ok((await readdir("drizzle")).includes("0073_change_seen.sql"));
});
