import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { adminWorkspace, runInWorkspace, type Workspace, type WorkspaceEnv } from "../lib/workspace/context";
import { clearWorkspaceKeys, keysVersion, loadWorkspaceKeys, providerKey, resolveKey } from "../lib/credentials/runtime";
import { deleteCredential, saveCredential } from "../lib/credentials/store";

const MASTER = "m".repeat(40);
const OWN = "tvly-" + "o".repeat(24);
const POOLED = "tvly-" + "p".repeat(24);

test("a workspace's own key wins, the pooled key is the fallback, and changes take effect", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const previous = process.env.TAVILY_API_KEY;
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    await db.prepare(await readFile("drizzle/0042_workspace_credentials.sql", "utf8")).run();
    const friend: Workspace = { ...adminWorkspace({ DB: db } as WorkspaceEnv), id: "friend", role: "member" };
    const other: Workspace = { ...friend, id: "other" };
    process.env.TAVILY_API_KEY = POOLED;

    assert.equal(providerKey("tavily"), POOLED, "outside a workspace the shared key applies");
    await loadWorkspaceKeys(friend, MASTER);
    runInWorkspace(friend, () => assert.deepEqual(resolveKey("tavily"), { value: POOLED, source: "pooled" }));

    await saveCredential(db, MASTER, "friend", "tavily", OWN);
    await loadWorkspaceKeys(friend, MASTER);
    assert.equal(providerKey("tavily"), POOLED, "cached for a minute");
    clearWorkspaceKeys("friend");
    await loadWorkspaceKeys(friend, MASTER);
    runInWorkspace(friend, () => {
      assert.deepEqual(resolveKey("tavily"), { value: OWN, source: "own" });
      assert.match(keysVersion(), /^tavily@/);
    });
    await loadWorkspaceKeys(other, MASTER);
    runInWorkspace(other, () => assert.equal(resolveKey("tavily")?.source, "pooled", "another workspace never sees it"));

    // Without the master key own keys cannot be read, so the shared one applies rather than failing.
    clearWorkspaceKeys("friend");
    await loadWorkspaceKeys(friend, "z".repeat(40));
    runInWorkspace(friend, () => assert.equal(resolveKey("tavily")?.source, "pooled"));

    clearWorkspaceKeys("friend");
    await loadWorkspaceKeys(friend, MASTER);
    await deleteCredential(db, "tavily");
    clearWorkspaceKeys("friend");
    await loadWorkspaceKeys(friend, MASTER);
    runInWorkspace(friend, () => assert.equal(resolveKey("tavily")?.source, "pooled"));

    delete process.env.TAVILY_API_KEY;
    runInWorkspace(friend, () => assert.equal(resolveKey("tavily"), undefined));
  } finally {
    if (previous === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = previous;
    clearWorkspaceKeys();
    await mf.dispose();
  }
});
