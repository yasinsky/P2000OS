import assert from "node:assert/strict";
import test from "node:test";
import { runLinkRefreshAfterWrite } from "../lib/competitive-intelligence/links-after-write";

test("a successful refresh after a write reports the links and nothing stale", async () => {
  assert.deepEqual(await runLinkRefreshAfterWrite("c1", async () => ({ links: 3 })), { links: 3, linksStale: false });
});

test("a failing refresh never throws: the write stands and the result says the links are stale", async () => {
  const result = await runLinkRefreshAfterWrite("c1", async () => { throw new Error("D1 unavailable"); });
  assert.deepEqual(result, { links: null, linksStale: true });
});
