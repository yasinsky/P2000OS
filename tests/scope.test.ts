import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SCOPE, canonicalScope, companyColor, companyScopeApplies, includesMarketContext, knowledgeCompanyIds, matchScope, parseScope, scopeIds, scopeLabel, serializeScope, toggleCompany, toScopeCompany } from "../lib/scope";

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
  assert.equal(scopeLabel({ mode: "others", ids: [] }, companies), "Bolt, Cirrus");
  assert.equal(scopeLabel(parseScope("b,c"), companies), "Bolt, Cirrus");
  assert.equal(scopeLabel(parseScope("a,b,c"), companies), "3 companies");
  assert.equal(companyColor("b"), companyColor("b"));
  assert.match(companyColor("anything"), /^#[0-9a-f]{6}$/);
});

test("legacy scope becomes an explicit active competitor subset without widening empty matches", () => {
  const portfolio = [
    ...companies,
    { id: "reg", name: "Regulator", category: "industry_governance" },
    { id: "old", name: "Archived", status: "archived" },
  ];
  assert.deepEqual(canonicalScope(parseScope("others"), portfolio), { mode: "custom", ids: ["b", "c"] });
  const empty = canonicalScope(parseScope("others"), [companies[0]]);
  assert.equal(serializeScope(empty), "none");
  assert.deepEqual(parseScope(serializeScope(empty)), { mode: "custom", ids: [] });
  assert.deepEqual(scopeIds(empty, companies), []);
  assert.equal(scopeLabel(empty, companies), "No matching companies");
  assert.equal(serializeScope(DEFAULT_SCOPE), null);
  assert.deepEqual(toggleCompany(parseScope("none"), "b", companies), { mode: "custom", ids: ["b"] });
});

test("typed company identities retain Self, category and archive state", () => {
  assert.deepEqual(toScopeCompany({ id: "a", name: "Acme", isSelf: true, category: "competitor", status: "active" }),
    { id: "a", name: "Acme", self: true, category: "competitor", status: "active" });
});

test("shared and regulatory surfaces do not advertise a company filter", () => {
  for (const [path, tab] of [["/dataset", "personas"], ["/dataset", "regulators"], ["/settings", null], ["/dashboards", null], ["/regulators", null], ["/personas/a", null]]) {
    assert.equal(companyScopeApplies(path!, tab ?? null), false, `${path} ${tab}`);
  }
  for (const [path, tab] of [["/dataset", "files"], ["/dataset", "companies"], ["/exploration", "evidence"], ["/context", "timeline"]]) {
    assert.equal(companyScopeApplies(path!, tab ?? null), true, `${path} ${tab}`);
  }
});

test("regulatory market context is independent of company subsets and can be explicitly hidden, even under All", () => {
  const all = [...companies, { id: "reg", name: "Regulator", category: "industry_governance" }];
  assert.deepEqual(knowledgeCompanyIds("b", all), ["b", "reg"]);
  assert.deepEqual(knowledgeCompanyIds("b", all, false), ["b"]);
  assert.deepEqual(knowledgeCompanyIds(undefined, all, false), ["a", "b", "c"]);
  assert.deepEqual(knowledgeCompanyIds("none", all), ["reg"]);
  assert.deepEqual(knowledgeCompanyIds("none", all, false), []);
  assert.deepEqual(knowledgeCompanyIds("reg", all, false), [], "a legacy explicit regulator ID cannot override Hide");
  assert.equal(includesMarketContext(null), true);
  assert.equal(includesMarketContext("0"), false);
  assert.equal(includesMarketContext(["0", "1"]), false);
});
