import assert from "node:assert/strict";
import test from "node:test";
import { buildSummary } from "../lib/competitive-intelligence/change-summary";
import type { ChangeRow } from "../lib/competitive-intelligence/changes";

const row = (id: string, overrides: Partial<ChangeRow> = {}): ChangeRow => ({
  id, description: `Change ${id}`, typeLabel: "Partnership", eventDate: "2026-10-01", datePrecision: "day", discoveredAt: "2026-11-08T00:00:00.000Z",
  status: { label: "Accepted and reviewed", tone: "success" },
  evidence: [{ evidenceId: `ev-${id}`, title: "Release notes", excerpt: "quote", sourceUrl: "https://acme.example/notes" }],
  aiUnreviewed: false, inDossier: true, futureDated: false, mentions: 1, alsoDescribedAs: [], implication: null, isNew: null, ...overrides,
});
const base = { companyName: "Northwind Cloud", periodLabel: "Last 90 days (5 Sept 2026 to 4 Dec 2026)", coverage: { state: "ok" as const, explanation: "Monitored sources are current." }, origin: "https://app.example", why: "" };

test("every stated change carries its date, its source and a link that works when pasted", () => {
  const draft = buildSummary({ ...base, selected: [row("a")], totalInPeriod: 1, why: "We should answer on integrations." });
  assert.match(draft.text, /^Northwind Cloud: what changed, Last 90 days/);
  assert.match(draft.text, /• 1 Oct 2026: Change a \(Partnership\)/);
  assert.match(draft.text, /Source: Release notes https:\/\/acme\.example\/notes · https:\/\/app\.example\/competitive-intelligence\/evidence\/ev-a/);
  assert.deepEqual(draft.warnings, []);
  assert.equal(draft.included, 1);
});

test("the interpretation is labelled as the author's, and a missing one is a warning, not invented text", () => {
  const written = buildSummary({ ...base, selected: [row("a")], totalInPeriod: 1, why: "Directly threatens our Q1 plan." });
  assert.match(written.text, /Why it matters to us \(author's interpretation, not evidence\): Directly threatens our Q1 plan\./);
  const empty = buildSummary({ ...base, selected: [row("a")], totalInPeriod: 1, why: "   " });
  assert.doesNotMatch(empty.text, /Why it matters/);
  assert.equal(empty.warnings.length, 1);
});

test("a change with no stored evidence is never stated as fact and is disclosed", () => {
  const draft = buildSummary({ ...base, selected: [row("a"), row("b", { inDossier: false, evidence: [] })], totalInPeriod: 2, why: "x" });
  assert.doesNotMatch(draft.text, /Change b/);
  assert.match(draft.text, /Note: 1 selected change has no stored evidence and is left out\./);
  assert.equal(draft.omittedUncited, 1);
  const none = buildSummary({ ...base, selected: [row("b", { inDossier: false, evidence: [] })], totalInPeriod: 1, why: "x" });
  assert.match(none.warnings[0], /nothing to state as fact/);
});

test("precision, scheduling, AI-filed and partial selection are all said out loud", () => {
  const draft = buildSummary({
    ...base, why: "x", totalInPeriod: 4, coverage: { state: "failing", explanation: "unused here" },
    selected: [row("m", { datePrecision: "month", eventDate: "2026-10-01" }), row("s", { futureDated: true, eventDate: "2026-12-20" }), row("ai", { aiUnreviewed: true })],
  });
  assert.match(draft.text, /Oct 2026 \(month only\): Change m/);
  assert.match(draft.text, /scheduled 20 Dec 2026: Change s/);
  assert.match(draft.text, /Change ai \(Partnership\) \[AI-filed, not yet reviewed by a person\]/);
  assert.match(draft.text, /Note: Showing 3 of 4 accepted changes in this period\./);
  assert.match(draft.text, /Note: Every monitored source failed its last check, so recent changes may be missing\./);
});
