import assert from "node:assert/strict";
import test from "node:test";
import { createTtlCache } from "../lib/monitoring";

test("TTL cache reuses a value and coalesces concurrent loads", async () => {
  let calls = 0;
  const cached = createTtlCache(async () => {
    calls += 1;
    await Promise.resolve();
    return { call: calls };
  }, 10_000);

  const [first, second] = await Promise.all([cached(), cached()]);
  const third = await cached();

  assert.equal(calls, 1);
  assert.strictEqual(first, second);
  assert.strictEqual(second, third);
});

test("TTL cache does not retain rejected loads", async () => {
  let calls = 0;
  const cached = createTtlCache(async () => {
    calls += 1;
    if (calls === 1) throw new Error("temporary failure");
    return calls;
  }, 10_000);

  await assert.rejects(cached(), /temporary failure/);
  assert.equal(await cached(), 2);
});
