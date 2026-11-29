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
