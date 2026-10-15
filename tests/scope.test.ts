import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SCOPE, companyColor, matchScope, parseScope, scopeIds, scopeLabel, serializeScope, toggleCompany } from "../lib/scope";

const companies = [
  { id: "a", name: "Acme", self: true },
  { id: "b", name: "Bolt" },
  { id: "c", name: "Cirrus" },
];

test("scope round-trips through the URL and defaults safely", () => {
  assert.deepEqual(parseScope(null), DEFAULT_SCOPE);
  assert.deepEqual(parseScope("all"), DEFAULT_SCOPE);
  assert.deepEqual(parseScope(" , "), DEFAULT_SCOPE);
  assert.deepEqual(parseScope("others"), { mode: "others", ids: [] });
  assert.deepEqual(parseScope("b,c,b"), { mode: "custom", ids: ["b", "c"] });
  assert.equal(serializeScope(DEFAULT_SCOPE), null);
  assert.equal(serializeScope({ mode: "others", ids: [] }), "others");
  assert.equal(serializeScope(parseScope("b,c")), "b,c");
});

test("scope resolves to company ids, ignoring unknown ones", () => {
  assert.deepEqual(scopeIds(DEFAULT_SCOPE, companies), ["a", "b", "c"]);
  assert.deepEqual(scopeIds({ mode: "others", ids: [] }, companies), ["b", "c"]);
  assert.deepEqual(scopeIds(parseScope("c,zzz"), companies), ["c"]);
  assert.equal(matchScope({ mode: "others", ids: [] }, "a", companies), false);
  assert.equal(matchScope(DEFAULT_SCOPE, "a", companies), true);
});

test("toggling companies builds a custom set and falls back to all when emptied", () => {
  const one = toggleCompany(DEFAULT_SCOPE, "b", companies);
  assert.deepEqual(one, { mode: "custom", ids: ["b"] });
  const two = toggleCompany(one, "c", companies);
  assert.deepEqual(two.ids, ["b", "c"]);
  assert.deepEqual(toggleCompany(toggleCompany(two, "b", companies), "c", companies), DEFAULT_SCOPE);
  assert.deepEqual(toggleCompany(DEFAULT_SCOPE, "unknown", companies), DEFAULT_SCOPE);
});

test("scope labels and company colours are stable", () => {
  assert.equal(scopeLabel(DEFAULT_SCOPE, companies), "All companies");
  assert.equal(scopeLabel({ mode: "others", ids: [] }, companies), "Competitors only");
  assert.equal(scopeLabel(parseScope("b,c"), companies), "Bolt, Cirrus");
  assert.equal(scopeLabel(parseScope("a,b,c"), companies), "3 companies");
  assert.equal(companyColor("b"), companyColor("b"));
  assert.match(companyColor("anything"), /^#[0-9a-f]{6}$/);
});
