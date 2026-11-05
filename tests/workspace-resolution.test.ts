import assert from "node:assert/strict";
import test from "node:test";
import {
  activeWorkspace,
  adminWorkspace,
  clearWorkspaceCache,
  listWorkspaces,
  resolveWorkspace,
  runInWorkspace,
  workspaceScoped,
  WorkspaceAccessError,
  type WorkspaceEnv,
} from "../lib/workspace/context";

type Row = { role: string; workspaceId: string; disabledAt: string | null; pooledCapUsd?: number };

function fakeDb(users: Record<string, Row> | "missing", counter = { reads: 0 }) {
  return {
    counter,
    prepare(sql: string) {
      counter.reads += 1;
      let email = "";
      const statement = {
        bind(value: string) { email = value; return statement; },
        async first() {
          if (users === "missing") throw new Error("no such table: app_users");
          if (sql.includes("WHERE email")) return users[email] ?? null;
          return Object.keys(users).length ? { present: 1 } : null;
        },
        async all() {
          if (users === "missing") throw new Error("no such table: app_users");
          return { results: [...new Set(Object.values(users).filter((u) => u.role === "member" && !u.disabledAt).map((u) => ({ workspaceId: u.workspaceId })))] };
        },
      };
      return statement;
    },
  } as unknown as D1Database & { counter: { reads: number } };
}

const friendDb = fakeDb({});
function environment(users: Record<string, Row> | "missing", extra: Record<string, unknown> = {}): WorkspaceEnv {
  return { DB: fakeDb(users), DB_FRIEND: friendDb, ...extra } as unknown as WorkspaceEnv;
}

test.beforeEach(() => clearWorkspaceCache());

test("with no registered users everyone signed in is admin, as before", async () => {
  const workspace = await resolveWorkspace(environment({}), "anyone@example.com");
  assert.equal(workspace.role, "admin");
  assert.equal(workspace.id, "admin");
});

test("a missing app_users table keeps single-user behaviour", async () => {
  const workspace = await resolveWorkspace(environment("missing"), "me@example.com");
  assert.equal(workspace.role, "admin");
});

test("a member gets their own database and file prefix, never the admin's", async () => {
  const env = environment({
    "me@example.com": { role: "admin", workspaceId: "admin", disabledAt: null },
    "friend@example.com": { role: "member", workspaceId: "friend", disabledAt: null },
  });
  const admin = await resolveWorkspace(env, "Me@Example.com");
  const friend = await resolveWorkspace(env, "friend@example.com");
  assert.equal(admin.db, env.DB);
  assert.equal(friend.db, friendDb);
  assert.notEqual(friend.db, env.DB);
  assert.equal(friend.role, "member");
  assert.equal(friend.filesPrefix, "w/friend/");
  assert.equal(admin.filesPrefix, "");
});

test("unknown and disabled people are refused once users exist", async () => {
  const env = environment({
    "me@example.com": { role: "admin", workspaceId: "admin", disabledAt: null },
    "gone@example.com": { role: "member", workspaceId: "friend", disabledAt: "2026-11-01" },
  });
  await assert.rejects(resolveWorkspace(env, "stranger@example.com"), (e) => e instanceof WorkspaceAccessError && e.status === 403);
  await assert.rejects(resolveWorkspace(env, "gone@example.com"), (e) => e instanceof WorkspaceAccessError && e.status === 403);
});

test("a member whose database is not bound fails closed, not onto the admin database", async () => {
  const env = environment({ "x@example.com": { role: "member", workspaceId: "ghost", disabledAt: null } });
  await assert.rejects(resolveWorkspace(env, "x@example.com"), (e) => e instanceof WorkspaceAccessError && e.status === 503);
});

test("ADMIN_EMAILS always wins, even when the table has no row", async () => {
  const env = environment({ "other@example.com": { role: "member", workspaceId: "friend", disabledAt: null } }, { ADMIN_EMAILS: "boss@example.com" });
  assert.equal((await resolveWorkspace(env, "boss@example.com")).role, "admin");
});

test("no email (service token or local) uses the admin workspace", async () => {
  assert.equal((await resolveWorkspace(environment({ "a@b.c": { role: "member", workspaceId: "friend", disabledAt: null } }), null)).role, "admin");
});

test("lookups are cached so a request does not cost a read each time", async () => {
  const env = environment({ "friend@example.com": { role: "member", workspaceId: "friend", disabledAt: null } });
  const counter = (env.DB as unknown as { counter: { reads: number } }).counter;
  await resolveWorkspace(env, "friend@example.com", 1_000);
  const after = counter.reads;
  await resolveWorkspace(env, "friend@example.com", 2_000);
  assert.equal(counter.reads, after);
  await resolveWorkspace(env, "friend@example.com", 1_000 + 61_000);
  assert.ok(counter.reads > after);
});

test("background jobs run for the admin and every active member workspace", async () => {
  const env = environment({ "friend@example.com": { role: "member", workspaceId: "friend", disabledAt: null } });
  assert.deepEqual((await listWorkspaces(env)).map((w) => w.id), ["admin", "friend"]);
});

test("concurrent requests keep separate workspaces and separate service instances", async () => {
  const env = environment({});
  const friend = { ...adminWorkspace(env), id: "friend", role: "member" as const, db: friendDb };
  const admin = adminWorkspace(env);
  let created = 0;
  const service = workspaceScoped(() => ({ n: ++created }), () => activeWorkspace()!);
  const seen = await Promise.all([admin, friend, admin, friend].map((workspace) =>
    runInWorkspace(workspace, async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
      return { id: activeWorkspace()!.id, instance: service() };
    }),
  ));
  assert.equal(created, 2);
  assert.equal(seen[0].instance, seen[2].instance);
  assert.equal(seen[1].instance, seen[3].instance);
  assert.notEqual(seen[0].instance, seen[1].instance);
  assert.deepEqual(seen.map((s) => s.id), ["admin", "friend", "admin", "friend"]);
});

test("a database error other than a missing table refuses access instead of making everyone admin", async () => {
  const broken = { prepare() { return { bind() { return this; }, async first() { throw new Error("D1_ERROR: network connection lost"); } }; } } as unknown as D1Database;
  await assert.rejects(
    resolveWorkspace({ DB: broken } as unknown as WorkspaceEnv, "stranger@example.com"),
    (error: unknown) => error instanceof WorkspaceAccessError && error.status === 503,
  );
});

test("a member carries the pooled allowance the admin set, and the default when none is stored", async () => {
  const withAllowance = environment({ "f@example.com": { role: "member", workspaceId: "friend", disabledAt: null, pooledCapUsd: 12 } as Row });
  assert.equal((await resolveWorkspace(withAllowance, "f@example.com")).pooledCapUsd, 12);
  clearWorkspaceCache();
  const legacyRow = environment({ "f@example.com": { role: "member", workspaceId: "friend", disabledAt: null } });
  assert.equal((await resolveWorkspace(legacyRow, "f@example.com")).pooledCapUsd, 5);
  assert.equal((await resolveWorkspace(environment({}), "a@example.com")).pooledCapUsd, null, "the admin has no pooled allowance");
});

test("email capture paths are admin-only", async () => {
  const { isAdminOnlyPath } = await import("../lib/workspace/context");
  for (const path of ["/email-intake/verify-address", "/api/v1/email-intake/settings/handle", "/email-intake/release-notes"]) assert.ok(isAdminOnlyPath(path), path);
  for (const path of ["/settings", "/api/v1/settings/credentials", "/dataset", "/api/v1/email-intakes"]) assert.ok(!isAdminOnlyPath(path), path);
});
