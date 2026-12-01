import assert from "node:assert/strict";
import test from "node:test";
import { hasPendingDecisions, pendingDecisionGroups } from "../lib/competitive-intelligence/pending-decisions";

const sets = [
  { companyId: "a", companyName: "Acme", href: "/competitive-intelligence/companies/a?scan=1#profile-review" },
  { companyId: "a", companyName: "Acme", href: "/competitive-intelligence/companies/a?event=2#profile-review" },
];

test("a workspace with only a pending partner has something waiting, linked to that company's partners", () => {
  const groups = pendingDecisionGroups({ reviewSets: [], partners: [{ companyId: "b", companyName: "Beta", count: 2 }] });
  assert.equal(hasPendingDecisions(groups), true);
  const partners = groups.find((group) => group.kind === "partners")!;
  assert.equal(partners.count, 2);
  assert.equal(partners.href, "/competitive-intelligence/companies/b#company-partners");
  assert.equal(groups.find((group) => group.kind === "company_review")!.count, 0);
});

test("units stay separate and sets are grouped per company", () => {
  const groups = pendingDecisionGroups({ reviewSets: sets, partners: [{ companyId: "a", companyName: "Acme", count: 3 }] });
  assert.equal(groups.find((group) => group.kind === "company_review")!.count, 2);
  assert.equal(groups.find((group) => group.kind === "company_review")!.items[0]!.count, 2);
  assert.equal(groups.find((group) => group.kind === "partners")!.unit, "names");
});

test("a failed read is unavailable, never zero, and uncounted kinds are not claimed as zero", () => {
  const groups = pendingDecisionGroups({ reviewSets: null, partners: null });
  assert.equal(groups.find((group) => group.kind === "company_review")!.count, null);
  assert.equal(groups.find((group) => group.kind === "partners")!.count, null);
  assert.equal(groups.find((group) => group.kind === "regulation_names")!.count, undefined);
  assert.equal(hasPendingDecisions(groups), false);
});

test("several companies with partners link to the grouped list", () => {
  const groups = pendingDecisionGroups({ reviewSets: [], partners: [{ companyId: "a", companyName: "A", count: 1 }, { companyId: "b", companyName: "B", count: 1 }] });
  assert.match(groups.find((group) => group.kind === "partners")!.href, /category=review#pending-partners/);
});

import { openCapturedEmailCount } from "../lib/competitive-intelligence/pending-counts";

test("regulation names and captured emails are counted when supplied, unavailable when the read failed", () => {
  const counted = pendingDecisionGroups({ reviewSets: [], partners: [], regulationNames: 3, capturedEmails: 2 });
  assert.equal(counted.find((group) => group.kind === "regulation_names")?.count, 3);
  assert.equal(counted.find((group) => group.kind === "captured_files")?.count, 2);
  assert.equal(pendingDecisionGroups({ reviewSets: [], partners: [], regulationNames: null }).find((group) => group.kind === "regulation_names")?.count, null);
  assert.equal(pendingDecisionGroups({ reviewSets: [], partners: [] }).find((group) => group.kind === "regulation_names")?.count, undefined);
});

test("only emails neither imported nor dismissed are open", () => {
  assert.equal(openCapturedEmailCount([{ status: "already_present" }, { status: "dismissed" }, { status: "new" }, { status: "needs_review" }] as never), 2);
});

test("discovery workstreams are counted in their own unit and linked per company", () => {
  const groups = pendingDecisionGroups({ reviewSets: [], partners: [], discovery: [{ companyId: "a", companyName: "Acme", count: 2 }, { companyId: "b", companyName: "Beta", count: 1 }] });
  const discovery = groups.find((group) => group.kind === "discovery")!;
  assert.equal(discovery.count, 3);
  assert.equal(discovery.unit, "workstreams");
  assert.equal(discovery.items[0]!.href, "/competitive-intelligence/companies/a#content-discovery");
  assert.equal(hasPendingDecisions(groups), true);
  assert.equal(pendingDecisionGroups({ reviewSets: [], partners: [] }).find((group) => group.kind === "discovery")!.count, undefined);
  assert.equal(pendingDecisionGroups({ reviewSets: [], partners: [], discovery: null }).find((group) => group.kind === "discovery")!.count, null);
});
