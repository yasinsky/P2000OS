import assert from "node:assert/strict";
import test from "node:test";
import { blockingItems, describeBlocking, describeTally, eventOutcome, factOutcome, fieldOutcome, itemStatus, nextOpenItem, signalOutcome, tallyDecisions } from "../lib/competitive-intelligence/review-outcome";
import { diffWords } from "../lib/text-diff";
import { CLASSIFICATION_GROUPS, CLASSIFICATION_GUIDE } from "../lib/competitive-intelligence/classification-guide";
import { CI_TAXONOMY } from "../lib/competitive-intelligence/types";
import { evidenceHref, readArrival } from "../lib/competitive-intelligence/evidence-link";

test("signal outcome ties Accept/Edit/Reject to the same-signal answer", () => {
  assert.equal(signalOutcome({ decision: undefined, hasMatch: true, match: undefined }).tone, "idle");
  assert.equal(signalOutcome({ decision: "reject", hasMatch: true, match: "same" }).tone, "skip");
  assert.equal(signalOutcome({ decision: "accept", hasMatch: true, match: undefined }).tone, "blocked");
  assert.match(signalOutcome({ decision: "accept", hasMatch: true, match: "same" }).headline, /Joins the existing/);
  assert.match(signalOutcome({ decision: "edit", hasMatch: true, match: "new" }).detail, /edited wording/);
  assert.match(signalOutcome({ decision: "accept", hasMatch: false, match: undefined }).headline, /new signal/);
});

test("event outcome names the timeline date", () => {
  assert.match(eventOutcome({ decision: "accept", when: "2026-10" }).headline, /2026-10/);
});

test("tally, summary and blocking items", () => {
  const decisions = { a: "accept", b: "edit", c: "reject", d: undefined, e: "accept" } as const;
  const tally = tallyDecisions(["a", "b", "c", "d", "e"], decisions);
  assert.deepEqual(tally, { accept: 2, edit: 1, reject: 1, open: 1 });
  assert.equal(describeTally(tally), "2 accepted, 1 edited, 1 rejected");
  const blocking = blockingItems({ ids: ["a", "c", "d", "e"], decisions, reasons: {}, needsMatch: new Set(["a"]), matches: {} });
  assert.deepEqual(blocking, ["a", "c", "d"]);
  assert.deepEqual(blockingItems({ ids: ["a", "c"], decisions, reasons: { c: "wrong" }, needsMatch: new Set(["a"]), matches: { a: "same" } }), []);
});

test("word diff marks only what differs", () => {
  const { before, after } = diffWords("Acme integrates with Adobe InDesign.", "Acme integrates with Adobe InCopy and InDesign.");
  assert.ok(before.every((part) => part.kind === "same"));
  assert.ok(after.some((part) => part.kind === "added" && /InCopy/.test(part.text)));
  const same = diffWords("Same words here", "same words here!");
  assert.ok(same.after.every((part) => part.kind === "same"));
});

test("every taxonomy label has a guide and a group", () => {
  const grouped = CLASSIFICATION_GROUPS.flatMap((group) => group.slugs);
  for (const [slug] of CI_TAXONOMY) {
    assert.ok(CLASSIFICATION_GUIDE[slug], `guide for ${slug}`);
    assert.ok(grouped.includes(slug), `group for ${slug}`);
  }
  assert.equal(new Set(grouped).size, grouped.length);
});

test("evidence links carry the arrival context and reject unknown origins", () => {
  const href = evidenceHref({ evidenceId: "ev1", claim: "Acme sells X", excerpt: "sells X" }, "knowledge");
  const query = Object.fromEntries(new URL(href, "https://x.test").searchParams);
  assert.deepEqual(readArrival(query), { from: "knowledge", claim: "Acme sells X", excerpt: "sells X" });
  assert.equal(readArrival({ from: "elsewhere" }), null);
  assert.equal(readArrival(undefined), null);
});

test("item status, blocking summary and next open item", () => {
  assert.equal(itemStatus({ decision: undefined, reason: undefined, needsMatch: true, match: undefined }), "todo");
  assert.equal(itemStatus({ decision: "accept", reason: undefined, needsMatch: true, match: undefined }), "needs_match");
  assert.equal(itemStatus({ decision: "edit", reason: undefined, needsMatch: true, match: "new" }), "done");
  assert.equal(itemStatus({ decision: "reject", reason: undefined, needsMatch: true, match: undefined }), "needs_reason");
  assert.equal(itemStatus({ decision: "reject", reason: "wrong", needsMatch: false, match: undefined }), "done");
  assert.equal(describeBlocking(["todo", "todo", "needs_match", "done", "needs_reason"]), "2 need a decision · 1 needs a same-signal answer · 1 needs a rejection reason");
  assert.equal(describeBlocking(["done"]), "");
  assert.equal(nextOpenItem(["a", "b", "c", "d"], ["a", "d"], "b"), "d");
  assert.equal(nextOpenItem(["a", "b", "c", "d"], ["a"], "c"), "a");
  assert.equal(nextOpenItem(["a", "b"], [], "a"), null);
});

test("profile outcomes say what the profile gains", () => {
  assert.match(factOutcome({ decision: "edit" }).detail, /edited wording/);
  assert.equal(factOutcome({ decision: "reject" }).tone, "skip");
  assert.equal(fieldOutcome({ decision: "accept", fieldLabel: "products", mergeMode: "add" }).headline, "Adds to products");
  assert.equal(fieldOutcome({ decision: "accept", fieldLabel: "products", mergeMode: "overwrite" }).headline, "Replaces products");
  assert.equal(fieldOutcome({ decision: "edit", fieldLabel: "description" }).headline, "Updates description");
  assert.equal(fieldOutcome({ decision: "reject", fieldLabel: "description" }).headline, "Rejected: profile stays as it is");
});
