import assert from "node:assert/strict";
import test from "node:test";
import { ConflictError, LOST_RESPONSE_MESSAGE, LostResponseError, ensureOk, failureMessage, needsRefresh, requestJson } from "../lib/action-recovery";

const withFetch = async (impl: typeof fetch, run: () => Promise<void>) => {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try { await run(); } finally { globalThis.fetch = original; }
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("a request that never completes is a lost response, not a failure, and asks for a refresh", async () => {
  await withFetch((async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch, async () => {
    await assert.rejects(requestJson("/x", { method: "POST" }), (error: unknown) => error instanceof LostResponseError && error.message === LOST_RESPONSE_MESSAGE);
  });
  assert.equal(needsRefresh(new LostResponseError()), true);
  assert.match(LOST_RESPONSE_MESSAGE, /outcome is not known.*refreshed.*check it before trying again/);
});

test("a success whose body cannot be read is a lost answer; an error body can be empty", async () => {
  await withFetch((async () => new Response("not json", { status: 200 })) as typeof fetch, async () => {
    await assert.rejects(requestJson("/x"), LostResponseError);
  });
  await withFetch((async () => new Response("", { status: 500 })) as typeof fetch, async () => {
    const result = await requestJson("/x");
    assert.deepEqual([result.ok, result.status], [false, 500]);
    assert.throws(() => ensureOk(result, "The request could not be completed."), /could not be completed/);
  });
});

test("a 409 says the page was refreshed to the current state; other errors keep their message and code", async () => {
  await withFetch((async () => json({ error: "This workstream is already confirmed." }, 409)) as typeof fetch, async () => {
    const result = await requestJson("/x", { method: "POST" });
    assert.throws(() => ensureOk(result, "fallback"), (error: unknown) => error instanceof ConflictError && /already confirmed\. The page was refreshed to show the current state\./.test(error.message));
    assert.equal(needsRefresh(new ConflictError("x")), true);
  });
  await withFetch((async () => json({ error: "Add a website first.", code: "COMPANY_WEBSITE_MISSING" }, 422)) as typeof fetch, async () => {
    const result = await requestJson("/x", { method: "POST" });
    assert.throws(() => ensureOk(result, "fallback"), (error: unknown) => error instanceof Error && error.message === "Add a website first." && (error as { code?: string }).code === "COMPANY_WEBSITE_MISSING" && !needsRefresh(error));
  });
  await withFetch((async () => json({ ok: true })) as typeof fetch, async () => {
    assert.deepEqual(ensureOk(await requestJson("/x"), "fallback"), { ok: true });
  });
  assert.equal(failureMessage(new Error(""), "fallback"), "fallback");
  assert.equal(failureMessage("boom", "fallback"), "fallback");
});
