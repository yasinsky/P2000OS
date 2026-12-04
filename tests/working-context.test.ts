import assert from "node:assert/strict";
import test from "node:test";
import { localViewHref, workingContextHref } from "../lib/working-context";
import { parseStatementFilters, selectedSourceIds, statementReturnHref } from "../lib/statement-filters";
import nextConfig from "../next.config";

test("list -> detail -> related detail -> back retains scope, filters and origin", () => {
  const list = "/exploration?tab=evidence&scope=b&q=pricing&showArchived=1&category=pricing";
  const detail = workingContextHref("/competitive-intelligence/evidence/e1", list);
  assert.equal(new URL(detail, "https://test").searchParams.get("scope"), "b");
  assert.equal(workingContextHref("/exploration?tab=evidence", detail, true), list);
  const related = workingContextHref("/competitive-intelligence/evidence/e2", detail);
  assert.equal(workingContextHref("/exploration?tab=evidence", related, true), detail);
  assert.equal(workingContextHref("/exploration?tab=evidence", workingContextHref("/exploration?tab=evidence", related, true), true), list);
});

test("company tabs preserve working context, while explicit destination scope wins", () => {
  const list = "/dataset?tab=companies&scope=b&showArchived=1";
  const company = workingContextHref("/competitive-intelligence/companies/b", list);
  const sources = workingContextHref("/competitive-intelligence/companies/b?tab=sources", company);
  assert.equal(new URL(sources, "https://test").searchParams.get("returnTo"), list);
  assert.equal(new URL(sources, "https://test").searchParams.get("scope"), "b");
  const insights = workingContextHref("/context?scope=c", sources);
  assert.equal(new URL(insights, "https://test").searchParams.get("scope"), "c");
});

test("return navigation rejects external, control-character and non-view destinations", () => {
  assert.equal(localViewHref(`/${"a".repeat(6001)}`), null);
  for (const unsafe of ["https://outside.test", "//outside.test/exploration", "/\\outside.test", "/api/delete", "/login", "/exploration\n", "/exploration/../api/delete"]) {
    assert.equal(localViewHref(unsafe), null, unsafe);
    const from = `/competitive-intelligence/evidence/e1?scope=b&returnTo=${encodeURIComponent(unsafe)}`;
    assert.equal(workingContextHref("/exploration?tab=evidence", from, true), "/exploration?tab=evidence&scope=b");
  }
});

test("default all-sources selection follows client scope expansion and contraction", () => {
  assert.deepEqual(selectedSourceIds(null, ["s1", "s2"]), ["s1", "s2"]);
  assert.deepEqual(selectedSourceIds(null, ["s1", "s2", "s3"]), ["s1", "s2", "s3"]);
  assert.deepEqual(selectedSourceIds(null, ["s3"]), ["s3"]);
});

test("deliberate source restrictions persist but never include ineligible sources", () => {
  assert.deepEqual(selectedSourceIds(["s1", "s3"], ["s1", "s2"]), ["s1"]);
  assert.deepEqual(selectedSourceIds(["s1", "s3"], ["s1", "s2", "s3"]), ["s1", "s3"]);
  assert.deepEqual(selectedSourceIds([], ["s1"]), []);
});

test("statement detail return serializes every local filter, including zero selected sources", () => {
  const filters = { q: "security", theme: "security", sentiment: "mixed", sources: ["s1"] };
  const href = statementReturnHref("/exploration?scope=b&persona=p", filters);
  assert.deepEqual(parseStatementFilters(new URL(href, "https://test").searchParams), filters);
  const none = statementReturnHref(href, { ...filters, sources: [] });
  assert.deepEqual(parseStatementFilters(new URL(none, "https://test").searchParams).sources, []);
  const clear = statementReturnHref(href, { q: "", theme: "All", sentiment: "All", sources: null });
  const params = new URL(clear, "https://test").searchParams;
  assert.deepEqual(parseStatementFilters(params), { q: "", theme: "All", sentiment: "All", sources: null });
  assert.equal(params.get("scope"), "b");
  assert.equal(params.get("persona"), "p");
});

test("legacy company insights redirect precedes the general redirect and maps company to scope", async () => {
  const redirects = await nextConfig.redirects!();
  const matches = redirects.filter((rule) => rule.source === "/competitive-intelligence/insights");
  assert.equal(matches[0].destination, "/context?scope=:companyId");
  assert.equal(matches[0].has?.[0].type, "query");
  assert.equal(matches[1].destination, "/context");
});

test("regulatory context inclusion follows navigation, while explicit source handoffs may reveal it", () => {
  const from = "/exploration?scope=b&market=0";
  assert.equal(workingContextHref("/context?tab=timeline", from), "/context?tab=timeline&scope=b&market=0");
  assert.equal(workingContextHref("/exploration?tab=statements&evidence=reg&market=1", from), "/exploration?tab=statements&evidence=reg&market=1&scope=b");
  const detail = workingContextHref("/competitive-intelligence/evidence/e1", from);
  assert.equal(workingContextHref("/exploration", detail, true), from);
});

import { returnLabel } from "../lib/working-context";

test("Issue Center, Dashboards and Settings are valid return destinations", () => {
  const issues = "/competitive-intelligence/issues?category=scan&status=all";
  const review = workingContextHref("/competitive-intelligence/companies/b?scan=s1#profile-review", issues);
  assert.equal(new URL(review, "https://test").searchParams.get("returnTo"), issues);
  assert.equal(workingContextHref("/dataset?tab=companies", review, true), issues);
  for (const href of ["/dashboards?tab=usage", "/settings?tab=keys"]) assert.equal(localViewHref(href), href);
});

test("timeline event and file selection survive an evidence detour", () => {
  const timeline = "/context?tab=timeline&scope=b&event=ev1";
  const evidence = workingContextHref("/competitive-intelligence/evidence/e1", timeline);
  assert.equal(workingContextHref("/context?tab=timeline", evidence, true), timeline);
  const files = "/dataset?tab=files&attention=1&file=f1";
  assert.equal(workingContextHref("/dataset?tab=files", workingContextHref("/competitive-intelligence/evidence/f1", files), true), files);
});

test("back label names the resolved destination", () => {
  assert.equal(returnLabel("/competitive-intelligence/issues?status=all"), "Issue Center");
  assert.equal(returnLabel("/dataset?tab=files&file=f1"), "Dataset · Files");
  assert.equal(returnLabel("/context?tab=timeline&event=ev1"), "Context · Timeline");
  assert.equal(returnLabel("https://outside.test"), null);
});

test("a detail link can remember the list row it came from, and Back returns to that row", async () => {
  const { workingContextHref } = await import("../lib/working-context");
  const detail = workingContextHref("/competitive-intelligence/evidence/e1", "/exploration?tab=signals&claimType=2#signal-s9");
  assert.match(detail, /returnTo=%2Fexploration%3Ftab%3Dsignals%26claimType%3D2%23signal-s9/);
  const back = workingContextHref("/exploration?tab=signals", detail, true);
  assert.equal(back, "/exploration?tab=signals&claimType=2#signal-s9");
});

test("content discovery and customer stories are return destinations, and the way back is remembered through both", () => {
  const coverage = "/dataset?tab=sources&view=coverage&scope=b";
  const discovery = workingContextHref("/competitive-intelligence/discovery?company=c1", coverage);
  assert.equal(new URL(discovery, "https://test").searchParams.get("returnTo"), coverage);
  assert.equal(new URL(discovery, "https://test").searchParams.get("scope"), "b");
  // Back from discovery returns to the Coverage view the person came from.
  assert.equal(workingContextHref("/dataset?tab=sources&view=coverage", discovery, true), coverage);

  // From discovery on to the stories page and back: stories return to discovery, and discovery still returns to Coverage.
  const stories = workingContextHref("/competitive-intelligence/customer-stories?company=c1", discovery);
  assert.equal(workingContextHref("/competitive-intelligence/discovery", stories, true), discovery);
  assert.equal(workingContextHref("/dataset?tab=sources&view=coverage", workingContextHref("/competitive-intelligence/discovery", stories, true), true), coverage);

  // From the Issue Center, back goes to the Issue Center.
  const issues = "/competitive-intelligence/issues?category=review";
  const fromIssues = workingContextHref("/competitive-intelligence/discovery", issues);
  assert.equal(workingContextHref("/dataset?tab=sources&view=coverage", fromIssues, true), issues);
});

test("back labels name Content discovery, Customer stories and the Coverage view", () => {
  assert.equal(returnLabel("/competitive-intelligence/discovery?company=c1"), "Content discovery");
  assert.equal(returnLabel("/competitive-intelligence/customer-stories"), "Customer stories");
  assert.equal(returnLabel("/dataset?tab=sources&view=coverage&scope=b"), "Dataset · Sources · Coverage");
  assert.equal(returnLabel("/dataset?tab=sources"), "Dataset · Sources");
  assert.equal(returnLabel("/dataset?tab=files&view=coverage"), "Dataset · Files", "a view is named only for the tab that has it");
});

test("dossier versions retain the originating list through an evidence detour", () => {
  const list = "/context?tab=dossiers&scope=c1&market=0#company-c1";
  const dossier = workingContextHref("/competitive-intelligence/companies/c1?tab=dossier", list);
  const version = workingContextHref("/competitive-intelligence/companies/c1?tab=dossier&version=2", dossier);
  const evidence = workingContextHref("/competitive-intelligence/evidence/e1", version);
  assert.equal(workingContextHref("/exploration?tab=evidence", evidence, true), version);
  assert.equal(workingContextHref("/context?tab=dossiers", version, true), list);
  assert.equal(returnLabel(version), "Company · Dossier");
  assert.equal(returnLabel(list), "Context · Dossiers");
});

test("Timeline return destination from Ask is a validated local view with a named label", () => {
  const back = localViewHref("/exploration?scope=a%2Cb");
  assert.equal(back, "/exploration?scope=a%2Cb");
  assert.equal(returnLabel(back as string), "Exploration");
  assert.equal(localViewHref("https://evil.example/exploration"), null);
  assert.equal(localViewHref("//evil.example"), null);
});

test("a Changes return destination is named and keeps its period", () => {
  const href = "/context?tab=changes&days=30&scope=a";
  assert.equal(returnLabel(href), "Context · Changes");
  assert.equal(localViewHref(href), href);
});
