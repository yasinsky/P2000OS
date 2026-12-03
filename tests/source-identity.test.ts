import assert from "node:assert/strict";
import test from "node:test";
import { IDENTITY_CONFIRMED_NOTE, IDENTITY_MISMATCH_PREFIX, isIdentityHeld, sourceIdentityMismatch, sourceRowAction } from "../lib/competitive-intelligence/source-identity";

const company = { name: "Tangelo Software", websiteUrl: "https://tangelo.software", legalEntities: [] as string[] };
const linkedin = { canonicalUrl: "https://www.linkedin.com/company/jointangelo", registerNote: null as string | null };

test("a third-party page about something else is held", () => {
  const reason = sourceIdentityMismatch({ company, source: linkedin, title: "Tangelo | LinkedIn", text: "Tangelo is a food as medicine company delivering produce prescriptions to patients." });
  assert.ok(reason?.startsWith(IDENTITY_MISMATCH_PREFIX));
});

test("a page with the company name and category terms passes", () => {
  assert.equal(sourceIdentityMismatch({ company, source: linkedin, title: "Tangelo Software", text: "Tangelo Software builds ESRS and iXBRL tagging for annual report disclosure." }), null);
});

test("the company's own domain is not checked, and a confirmed source is not held again", () => {
  assert.equal(sourceIdentityMismatch({ company, source: { canonicalUrl: "https://tangelo.software/blog", registerNote: null }, title: "Blog", text: "Hello" }), null);
  assert.equal(sourceIdentityMismatch({ company, source: { ...linkedin, registerNote: IDENTITY_CONFIRMED_NOTE }, title: "Tangelo", text: "food as medicine" }), null);
  assert.equal(sourceIdentityMismatch({ company, source: linkedin, title: "", text: "  " }), null);
});

test("only identity-held blocked sources are treated as held", () => {
  assert.equal(isIdentityHeld({ monitoringState: "blocked", registerNote: `${IDENTITY_MISMATCH_PREFIX} x` }), true);
  assert.equal(isIdentityHeld({ monitoringState: "blocked", registerNote: "Blocked by robots" }), false);
  assert.equal(isIdentityHeld({ monitoringState: "monitor", registerNote: `${IDENTITY_MISMATCH_PREFIX} x` }), false);
});

test("a held source offers confirmation instead of Capture, which the scan route would refuse", () => {
  const row = { kind: "source" as const, companyStatus: "active" as const, monitoringState: "blocked", note: `${IDENTITY_MISMATCH_PREFIX} this source may belong to a different organisation than Workiva Inc.` };
  assert.equal(sourceRowAction(row), "held");
  // Setting it back to monitored (the confirm button, or editing Monitoring) makes Capture available again.
  assert.equal(sourceRowAction({ ...row, monitoringState: "monitor", note: IDENTITY_CONFIRMED_NOTE }), "capture");
  assert.equal(sourceRowAction({ ...row, monitoringState: "monitor" }), "capture");
  // Blocked for other reasons (robots, login) still offers Capture: a manual retry may use a fallback route.
  assert.equal(sourceRowAction({ ...row, note: "Blocked by robots.txt" }), "capture");
  assert.equal(sourceRowAction({ ...row, companyStatus: "archived" }), "read_only");
  assert.equal(sourceRowAction({ ...row, kind: "candidate" }), "none");
});
