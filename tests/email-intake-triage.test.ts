import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";
import {
  COMPANY_RESEMBLANCE_THRESHOLD,
  detectCommercialThemes,
  findCompanyResemblance,
  nameSimilarity,
  rankTriageQueue,
  scoreEmailPriority,
  suggestTriageAction,
  EMPTY_LINK_SUMMARY,
  type TrackedCompany,
  type TriageLinkSummary,
} from "../lib/email-intake/triage-priority";
import {
  bodyShingles,
  detectDuplicateLinks,
  jaccardSimilarity,
  normalizeBodyForComparison,
  type DuplicateCandidate,
} from "../lib/email-intake/near-duplicate";
import type { EmailIntakeListItem } from "../lib/email-intake/types";

const NOW = new Date("2026-09-24T12:00:00.000Z");

function email(overrides: Partial<EmailIntakeListItem> = {}): EmailIntakeListItem {
  return {
    id: "email-1",
    ingestionId: "ingestion-1",
    subject: "Quarterly update",
    bodySnippet: "A regular product update with no offer.",
    originalSenderName: "Acme",
    originalSenderEmail: "news@acme.com",
    sentAt: "2026-09-24T08:00:00.000Z",
    receivedAt: "2026-09-24T08:00:05.000Z",
    noteText: null,
    parsingStatus: "processed",
    overallConfidence: 0.97,
    duplicateOfEmailId: null,
    hasAttachments: false,
    createdAt: "2026-09-24T08:00:06.000Z",
    archivedAt: null,
    deletedAt: null,
    matchedCompany: null,
    ...overrides,
  };
}

const companies: TrackedCompany[] = [
  { id: "company-tangelo", name: "Tangelo", websiteUrl: "https://tangelo-pulse.com" },
  { id: "company-workiva", name: "Workiva", websiteUrl: "https://www.workiva.com" },
];

const baseContext = { links: EMPTY_LINK_SUMMARY, duplicate: null, resemblance: null, now: NOW };

test("commercial themes are matched on whole words only", () => {
  assert.deepEqual(
    detectCommercialThemes(email({ subject: "Lifetime deal: 40% off all plans" })).sort(),
    ["offer", "pricing"],
  );
  // "planning" must not register as the "plan" pricing term.
  assert.deepEqual(detectCommercialThemes(email({ subject: "Planning workshop", bodySnippet: null })), []);
});

test("a confirmed company outranks an unmatched recent send, and every reason is stated", () => {
  const confirmed = scoreEmailPriority(
    email({ matchedCompany: { companyId: "company-workiva", companyName: "Workiva", confidence: 0.9, status: "confirmed", evidenceId: "evidence-1" } }),
    baseContext,
  );
  const unmatched = scoreEmailPriority(email(), baseContext);
  assert.ok(confirmed.score > unmatched.score);
  assert.ok(confirmed.reasons.some((reason) => reason.code === "confirmed_company"));
  assert.ok(confirmed.reasons.every((reason) => reason.label.length > 0));
});

test("a routine newsletter with no new signal is demoted below a pricing announcement", () => {
  const newsletter = scoreEmailPriority(
    email({ id: "email-newsletter", subject: "Weekly digest", bodySnippet: "View in browser · unsubscribe" }),
    baseContext,
  );
  const pricing = scoreEmailPriority(
    email({ id: "email-pricing", subject: "New pricing from 1 October" }),
    baseContext,
  );
  assert.ok(pricing.score > newsletter.score);
  assert.ok(newsletter.reasons.some((reason) => reason.code === "routine_newsletter" && reason.weight < 0));
});

test("captured content and social links raise priority", () => {
  const links: TriageLinkSummary = { ...EMPTY_LINK_SUMMARY, content: 2, total: 6, tracking: 4 };
  const withContent = scoreEmailPriority(email(), { ...baseContext, links });
  const withoutContent = scoreEmailPriority(email(), baseContext);
  assert.ok(withContent.score > withoutContent.score);
  assert.ok(withContent.reasons.some((reason) => reason.code === "captured_content"));
});

test("a duplicate copy is demoted and its reason names the relationship", () => {
  const duplicate = scoreEmailPriority(email(), {
    ...baseContext,
    duplicate: { canonicalEmailId: "email-canonical", similarity: 0.94, kind: "near" },
  });
  assert.ok(duplicate.reasons.some((reason) => reason.code === "duplicate_copy" && reason.weight < 0));
});

test("an unknown sender that resembles a tracked company is surfaced, unrelated senders are not", () => {
  assert.ok(nameSimilarity("tangelo", "Tangelo") >= COMPANY_RESEMBLANCE_THRESHOLD);
  const resemblance = findCompanyResemblance(
    { originalSenderEmail: "hello@tangelo-pulse.com", originalSenderName: "Tangelo Pulse" },
    companies,
  );
  assert.equal(resemblance?.companyId, "company-tangelo");
  assert.equal(
    findCompanyResemblance({ originalSenderEmail: "hello@babbel.com", originalSenderName: "Babbel" }, companies),
    null,
  );
});

test("suggested actions follow the decision the row actually needs", () => {
  assert.equal(
    suggestTriageAction(email(), { duplicate: { canonicalEmailId: "email-canonical", similarity: 1, kind: "exact" }, resemblance: null })?.action,
    "archive_duplicate",
  );
  assert.equal(
    suggestTriageAction(
      email({ matchedCompany: { companyId: "company-workiva", companyName: "Workiva", confidence: 0.9, status: "suggested", evidenceId: null } }),
      { duplicate: null, resemblance: null },
    )?.action,
    "confirm_match",
  );
  assert.equal(
    suggestTriageAction(email({ originalSenderEmail: null, overallConfidence: 0.18 }), { duplicate: null, resemblance: null })?.action,
    "needs_manual_parse",
  );
  assert.equal(
    suggestTriageAction(email(), {
      duplicate: null,
      resemblance: { companyId: "company-tangelo", companyName: "Tangelo", similarity: 0.9, matchedOn: "sender domain" },
    })?.action,
    "match_company",
  );
  assert.equal(
    suggestTriageAction(email(), { duplicate: null, resemblance: null })?.action,
    "mark_not_company",
  );
});

test("every suggested action explains itself", () => {
  const suggestion = suggestTriageAction(
    email({ matchedCompany: { companyId: "company-workiva", companyName: "Workiva", confidence: 0.9, status: "suggested", evidenceId: null } }),
    { duplicate: null, resemblance: null },
  );
  assert.match(suggestion!.reason, /Workiva/);
  assert.equal(suggestion!.companyId, "company-workiva");
});

test("ranking is deterministic and counts the copies linked to each canonical row", () => {
  const emails = [
    email({ id: "email-copy", subject: "Tangelo Pulse: lifetime deal" }),
    email({ id: "email-canonical", subject: "Tangelo Pulse: lifetime deal" }),
    email({ id: "email-routine", subject: "Weekly digest", bodySnippet: "unsubscribe" }),
  ];
  const input = {
    emails,
    linksByEmailId: new Map<string, TriageLinkSummary>(),
    duplicatesByEmailId: new Map([
      ["email-copy", { canonicalEmailId: "email-canonical", similarity: 0.93, kind: "near" as const }],
    ]),
    companies,
    now: NOW,
  };
  const first = rankTriageQueue(input);
  const second = rankTriageQueue(input);
  assert.deepEqual(first.map((row) => row.email.id), second.map((row) => row.email.id));
  assert.equal(first[0].email.id, "email-canonical");
  assert.equal(first.find((row) => row.email.id === "email-canonical")!.duplicateCount, 1);
  const order = first.map((row) => row.email.id);
  assert.ok(order.indexOf("email-copy") > order.indexOf("email-canonical"));
});

const tangeloBody = `Hi there,

Tangelo Pulse now includes a lifetime subscription for teams of any size.
Existing customers keep their current plan until renewal.
Book a walkthrough with the team this week to see the new workspace view.

The Tangelo team`;

function candidate(overrides: Partial<DuplicateCandidate> = {}): DuplicateCandidate {
  return {
    id: "email-1",
    subject: "Tangelo Pulse: lifetime subscription",
    senderEmailNormalized: "hello@tangelo-pulse.com",
    bodyText: tangeloBody,
    receivedAt: "2026-09-20T09:00:00.000Z",
    overallConfidence: 0.97,
    parsingStatus: "processed",
    duplicateOfEmailId: null,
    ...overrides,
  };
}

test("body normalization removes quote markers, URLs, addresses and numbers", () => {
  const normalized = normalizeBodyForComparison("> Visit https://a.test/x?id=7 or mail us@a.test — 40% off");
  assert.equal(normalized, "visit url or mail email off");
});

test("shingling and Jaccard similarity behave on identical and unrelated text", () => {
  const a = bodyShingles(normalizeBodyForComparison(tangeloBody));
  const b = bodyShingles(normalizeBodyForComparison(tangeloBody));
  assert.equal(jaccardSimilarity(a, b), 1);
  const unrelated = bodyShingles(normalizeBodyForComparison("A completely different message about invoicing and tax filings."));
  assert.ok(jaccardSimilarity(a, unrelated) < 0.1);
});

test("the Tangelo pair collapses to the cleanly parsed copy as canonical", () => {
  // The second forward arrived quoted, so it parsed worse; the better parse is
  // the copy the user should read even though it arrived first.
  const links = detectDuplicateLinks([
    candidate({ id: "email-clean" }),
    candidate({
      id: "email-quoted",
      parsingStatus: "needs_review",
      overallConfidence: 0.65,
      receivedAt: "2026-09-21T09:00:00.000Z",
      bodyText: tangeloBody.split("\n").map((line) => `> ${line}`).join("\n"),
    }),
  ]);
  assert.equal(links.size, 1);
  assert.equal(links.get("email-quoted")?.canonicalEmailId, "email-clean");
  assert.ok((links.get("email-quoted")?.similarity ?? 0) >= 0.82);
});

test("unrelated emails from the same sender are not linked as duplicates", () => {
  const links = detectDuplicateLinks([
    candidate({ id: "email-a" }),
    candidate({
      id: "email-b",
      subject: "Tangelo Pulse: invoice for August",
      bodyText: "Your invoice is attached. Payment terms are unchanged and support hours stay the same across every region we serve.",
    }),
  ]);
  assert.equal(links.size, 0);
});

test("an exact link recorded by the processor is preserved and marked exact", () => {
  const links = detectDuplicateLinks([
    candidate({ id: "email-original" }),
    candidate({ id: "email-resend", duplicateOfEmailId: "email-original", parsingStatus: "duplicate" }),
  ]);
  assert.equal(links.get("email-resend")?.canonicalEmailId, "email-original");
  assert.equal(links.get("email-resend")?.kind, "exact");
});

test("three copies collapse into one group with a single canonical", () => {
  const links = detectDuplicateLinks([
    candidate({ id: "email-a", overallConfidence: 0.97 }),
    candidate({ id: "email-b", overallConfidence: 0.9, receivedAt: "2026-09-21T09:00:00.000Z" }),
    candidate({ id: "email-c", overallConfidence: 0.88, receivedAt: "2026-09-22T09:00:00.000Z" }),
  ]);
  assert.equal(links.size, 2);
  assert.deepEqual(
    [...new Set([...links.values()].map((link) => link.canonicalEmailId))],
    ["email-a"],
  );
});

function loadTriageList() {
  return loadServerModule<typeof import("../components/email-intake-triage")>(
    "components/email-intake-triage.tsx",
    { "next/navigation": { useRouter: () => ({ refresh() {}, push() {} }) } },
  ).EmailTriageList;
}

test("the queue shows the reasons for a row's position and its suggested action", () => {
  const EmailTriageList = loadTriageList();
  const rows = rankTriageQueue({
    emails: [email({ subject: "Workiva: new pricing tiers", matchedCompany: { companyId: "company-workiva", companyName: "Workiva", confidence: 0.9, status: "suggested", evidenceId: null } })],
    linksByEmailId: new Map([["email-1", { ...EMPTY_LINK_SUMMARY, content: 1, total: 3 }]]),
    duplicatesByEmailId: new Map(),
    companies,
    now: NOW,
  });
  const markup = renderToStaticMarkup(createElement(EmailTriageList, { rows, bulkActions: true }));
  assert.match(markup, /Suggested · Workiva/);
  assert.match(markup, /Mentions pricing/);
  assert.match(markup, /Confirm Workiva/);
  assert.match(markup, /type="checkbox"/);
  assert.match(markup, /Archive duplicates \(0\)/);
});

test("the Inbox collapses a linked copy under its canonical row", () => {
  const EmailTriageList = loadTriageList();
  const rows = rankTriageQueue({
    emails: [
      email({ id: "email-canonical", subject: "Tangelo Pulse: lifetime subscription" }),
      email({ id: "email-copy", subject: "Tangelo Pulse: lifetime subscription" }),
    ],
    linksByEmailId: new Map(),
    duplicatesByEmailId: new Map([
      ["email-copy", { canonicalEmailId: "email-canonical", similarity: 0.93, kind: "near" as const }],
    ]),
    companies,
    now: NOW,
  });
  const markup = renderToStaticMarkup(createElement(EmailTriageList, { rows }));
  assert.doesNotMatch(markup, /email-intake\/emails\/email-copy/);
  assert.match(markup, /1 linked copy/);
  assert.match(markup, /Show the linked copy/);
});
