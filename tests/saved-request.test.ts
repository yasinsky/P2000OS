import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ConflictError, LostResponseError, ensureOk, isStateConflict, requestJson } from "../lib/action-recovery";
import { validRequestId } from "../lib/competitive-intelligence/http";
import { WATCH_POLL_MS, chooseRequestId, savedRequestStore } from "../lib/saved-request";

const memory = () => {
  const data = new Map<string, string>();
  return { data, store: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) } };
};

test("a saved request reference is reused only when the server never saw it", () => {
  let made = 0;
  const make = () => `new-${++made}`;
  assert.equal(chooseRequestId("saved", "not_started", make), "saved", "a lost request is repeated under the same reference");
  for (const status of ["failed", "blocked", "stale", "captured", "succeeded", "unchanged", "running", null, undefined]) {
    assert.equal(chooseRequestId("saved", status, make).startsWith("new-"), true, `a ${String(status)} request starts a new attempt`);
  }
  assert.equal(chooseRequestId(null, "not_started", make).startsWith("new-"), true, "nothing saved means a new reference");
  assert.equal(WATCH_POLL_MS, 5000);
});

test("the reference store keeps one value per key under a prefix and never throws", () => {
  const { data, store } = memory();
  const requests = savedRequestStore("capture-source:v1:", () => store);
  assert.equal(requests.read("a"), null);
  requests.save("a", "id-1");
  requests.save("b", "id-2");
  assert.deepEqual([...data.keys()], ["capture-source:v1:a", "capture-source:v1:b"]);
  assert.equal(requests.read("a"), "id-1");
  requests.clear("a");
  assert.deepEqual([requests.read("a"), requests.read("b")], [null, "id-2"], "clearing one key leaves the other");
  const broken = savedRequestStore("x:", () => ({ getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } }));
  assert.equal(broken.read("a"), null);
  assert.doesNotThrow(() => { broken.save("a", "id"); broken.clear("a"); });
  assert.equal(savedRequestStore("x:", () => null).read("a"), null, "no storage at all is fine");
});

test("a person's Stop is not a lost answer, and only a moved-on state is a conflict", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => { throw new DOMException("aborted", "AbortError"); }) as typeof fetch;
    await assert.rejects(requestJson("/x"), (error: unknown) => error instanceof DOMException && error.name === "AbortError" && !(error instanceof LostResponseError));
  } finally { globalThis.fetch = original; }
  assert.equal(isStateConflict(409, undefined), true);
  assert.equal(isStateConflict(409, "MONTHLY_CAP_REACHED"), false, "a cap is a rule, not stale state");
  assert.equal(isStateConflict(409, "SOURCE_SCAN_CONFLICT"), false, "an in-progress run is not stale state");
  assert.equal(isStateConflict(500, undefined), false);
  assert.throws(() => ensureOk({ ok: false, status: 409, data: { error: "Monthly cap reached.", code: "MONTHLY_CAP_REACHED" } }, "x"), (error: unknown) => error instanceof Error && !(error instanceof ConflictError) && error.message === "Monthly cap reached.");
  assert.throws(() => ensureOk({ ok: false, status: 409, data: { error: "Already decided." } }, "x"), ConflictError);
});

test("one shared check validates every request reference", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.equal(validRequestId(id, "CODE", "Use a valid ID."), id);
  for (const bad of [undefined, null, 7, "", "not-a-uuid", `${id}x`]) {
    assert.throws(() => validRequestId(bad, "CODE", "Use a valid ID."), (error: unknown) => (error as { code?: string; status?: number }).code === "CODE" && (error as { status?: number }).status === 400);
  }
});

test("the four recovering components share the reference rules instead of keeping their own copies", async () => {
  for (const file of ["components/rail/compose-dossier-button.tsx", "components/competitive-intelligence-actions.tsx", "components/rail/backfill-button.tsx", "components/rail/linked-documents-panel.tsx"]) {
    const source = await readFile(file, "utf8");
    assert.match(source, /chooseRequestId\(/, `${file} chooses its request reference with the shared rule`);
    assert.match(source, /savedRequestStore\(/, `${file} keeps its reference in the shared store`);
    assert.doesNotMatch(source, /!== "not_started"\) id = crypto\.randomUUID|prior\?\.status !== "not_started"/, `${file} has no private copy of the reuse rule`);
  }
  for (const file of ["components/rail/compose-dossier-button.tsx", "components/competitive-intelligence-actions.tsx", "components/rail/backfill-button.tsx", "components/rail/linked-documents-panel.tsx"]) {
    assert.match(await readFile(file, "utf8"), /useRequestWatch/, `${file} polls through the shared watch`);
  }
});

test("every route that replays by a request reference validates it with the shared check", async () => {
  for (const file of [
    "app/api/v1/competitive-intelligence/sources/[sourceId]/scan/route.ts", "app/api/v1/competitive-intelligence/sources/[sourceId]/backfill/route.ts",
    "app/api/v1/competitive-intelligence/evidence/[evidenceId]/documents/route.ts", "app/api/v1/competitive-intelligence/companies/[companyId]/dossiers/route.ts",
    "app/api/v1/competitive-intelligence/chat/events/route.ts",
  ]) {
    const source = await readFile(file, "utf8");
    assert.match(source, /validRequestId as sharedRequestId/, file);
    assert.doesNotMatch(source, /const REQUEST_ID = /, `${file} no longer carries its own pattern`);
  }
});
