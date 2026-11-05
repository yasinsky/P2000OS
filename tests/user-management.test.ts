import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { addMember, listUsers, updateMember, UserInputError } from "../lib/users/store";
import { clearWorkspaceCache, resolveWorkspace, type WorkspaceEnv } from "../lib/workspace/context";

async function setup() {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB", "DB_FRIEND"] });
  const db = await mf.getD1Database("DB") as unknown as D1Database;
  const friend = await mf.getD1Database("DB_FRIEND") as unknown as D1Database;
  for (const file of ["0041_app_users.sql", "0043_pooled_spend.sql"]) {
    for (const sql of (await readFile(`drizzle/${file}`, "utf8")).split("--> statement-breakpoint")) {
      // 0043 also alters usage_events, which this test does not need.
      if (sql.trim() && !/usage_events/.test(sql)) await db.prepare(sql).run();
    }
  }
  return { mf, db, env: { DB: db, DB_FRIEND: friend } as unknown as WorkspaceEnv };
}

test("an admin adds, pauses and restores a member, and the allowance reaches their workspace", async () => {
  const { mf, db, env } = await setup();
  try {
    clearWorkspaceCache();
    await addMember(db, env, { email: " Friend@Example.com ", workspaceId: "friend", pooledCapUsd: 8 }, "me@example.com");
    const users = await listUsers(db, env);
    assert.deepEqual(users.map((u) => [u.email, u.role]), [["me@example.com", "admin"], ["friend@example.com", "member"]], "the adding admin is registered so they are not locked out");
    assert.equal(users[1].databaseBound, true);

    const member = await resolveWorkspace(env, "friend@example.com");
    assert.equal(member.role, "member");
    assert.equal(member.pooledCapUsd, 8);

    await updateMember(db, { email: "friend@example.com", disabled: true });
    clearWorkspaceCache();
    await assert.rejects(resolveWorkspace(env, "friend@example.com"), /not been given access/);
    await updateMember(db, { email: "friend@example.com", disabled: false, pooledCapUsd: 12.345 });
    clearWorkspaceCache();
    assert.equal((await resolveWorkspace(env, "friend@example.com")).pooledCapUsd, 12.35);
  } finally { await mf.dispose(); }
});

test("bad input, unbound databases, duplicates and admins are refused", async () => {
  const { mf, db, env } = await setup();
  try {
    const refuses = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, (e: unknown) => e instanceof UserInputError && pattern.test(e.message));
    await refuses(addMember(db, env, { email: "nope", workspaceId: "friend" }, null), /valid email/);
    await refuses(addMember(db, env, { email: "a@b.co", workspaceId: "Bad Name!" }, null), /workspace name/);
    await refuses(addMember(db, env, { email: "a@b.co", workspaceId: "admin" }, null), /admin workspace/);
    await refuses(addMember(db, env, { email: "a@b.co", workspaceId: "ghost" }, null), /DB_GHOST/);
    await refuses(addMember(db, env, { email: "a@b.co", workspaceId: "friend", pooledCapUsd: -1 }, null), /allowance/);
    await addMember(db, env, { email: "a@b.co", workspaceId: "friend" }, null);
    await refuses(addMember(db, env, { email: "a@b.co", workspaceId: "friend" }, null), /already registered/);
    await db.prepare("INSERT INTO app_users (email, role, workspace_id, created_at) VALUES ('boss@b.co','admin','admin','x')").run();
    await refuses(updateMember(db, { email: "boss@b.co", disabled: true }), /Admins are managed/);
    await refuses(updateMember(db, { email: "who@b.co", disabled: true }), /Unknown user/);
  } finally { await mf.dispose(); }
});
