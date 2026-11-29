import assert from "node:assert/strict";
import test from "node:test";
import { askSessionKey, loadAskSession, saveAskSession } from "../lib/ask-session";

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
};
const snap = { messages: [{ role: "ai", text: "intro" }, { role: "user", text: "How does pricing differ?" }], input: "and security?", readingIds: ["a"] };

test("a conversation resumes from the same workspace and scope", () => {
  const store = memory();
  const key = askSessionKey("ws1", "co1", undefined);
  saveAskSession(store, key, snap, false);
  assert.deepEqual(loadAskSession(store, key), snap);
});

test("another workspace or scope never reads it", () => {
  const store = memory();
  saveAskSession(store, askSessionKey("ws1", "co1", undefined), snap, false);
  assert.equal(loadAskSession(store, askSessionKey("ws2", "co1", undefined)), null);
  assert.equal(loadAskSession(store, askSessionKey("ws1", undefined, undefined)), null);
});

test("an untouched intro is not stored, corrupt or missing storage is ignored", () => {
  const store = memory();
  const key = askSessionKey("ws1", undefined, undefined);
  saveAskSession(store, key, { messages: [{ role: "ai", text: "intro" }], input: "", readingIds: null }, true);
  assert.equal(store.data.size, 0);
  store.setItem(key, "{not json");
  assert.equal(loadAskSession(store, key), null);
  assert.equal(loadAskSession(null, key), null);
  assert.doesNotThrow(() => saveAskSession(null, key, snap, false));
});
