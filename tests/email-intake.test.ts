import assert from "node:assert/strict";
import test from "node:test";
import {
  createDeduplicationFingerprint,
  normalizeEmailAddress,
  parseEmailParticipant,
  parseForwardedEmail,
  sanitizeFilename,
  sha256,
} from "../lib/email-intake/parser";
import { redactLinksForAnalysis } from "../lib/email-intake/link-redaction";
import type { EmailIntakeRawLink } from "../lib/email-intake/types";

const gmailForward = `Procurement objects to annual commitments. Keep this for packaging work.

---------- Forwarded message ---------
From: Jane Smith <jane@Customer.COM>
Date: 3 August 2026 at 14:32
Subject: Re: Enterprise proposal
To: Alex <alex@example.com>
Cc: Finance <finance@example.com>

We need a quarterly commitment option before legal can approve the proposal.`;

test("address normalization preserves the local part and lowercases the domain", () => {
  assert.equal(normalizeEmailAddress("  First.Last+Tag@Example.COM "), "First.Last+Tag@example.com");
});

test("participant parsing separates display name, raw address, and normalized address", () => {
  assert.deepEqual(parseEmailParticipant("Jane Smith <jane@Customer.COM>"), {
    displayName: "Jane Smith",
    emailRaw: "jane@Customer.COM",
    emailNormalized: "jane@customer.com",
  });
});

test("Gmail forwarding parser separates user note, original headers, and body", () => {
  const parsed = parseForwardedEmail(gmailForward);
  assert.equal(parsed.boundary.type, "gmail_forward");
  assert.equal(parsed.note.text, "Procurement objects to annual commitments. Keep this for packaging work.");
  assert.equal(parsed.original.sender.value?.emailNormalized, "jane@customer.com");
  assert.equal(parsed.original.subject.value, "Re: Enterprise proposal");
  assert.match(parsed.original.bodyText.value ?? "", /quarterly commitment option/);
  assert.equal(parsed.original.recipients.value?.[0]?.emailNormalized, "alex@example.com");
  assert.equal(parsed.original.cc.value?.[0]?.emailNormalized, "finance@example.com");
  assert.ok(parsed.overallConfidence >= 0.9);
  assert.deepEqual(parsed.warnings, []);
});

test("Apple Mail and Outlook boundaries are recognized deterministically", () => {
  const apple = parseForwardedEmail(`A note\n\nBegin forwarded message:\nFrom: A <a@example.com>\nDate: 2026-08-03T10:00:00Z\nSubject: Apple forward\nTo: b@example.com\n\nBody`);
  const outlook = parseForwardedEmail(`-----Original Message-----\nFrom: A <a@example.com>\nSent: 3 August 2026 10:00\nTo: b@example.com\nSubject: Outlook forward\n\nBody`);
  assert.equal(apple.boundary.type, "apple_forward");
  assert.equal(outlook.boundary.type, "outlook_original");
});

test("localized forwarded headers are parsed only for explicit supported labels", () => {
  const parsed = parseForwardedEmail(`---------- Forwarded message ---------\nFrån: Anna <anna@example.se>\nSkickat: 2026-08-03T09:00:00Z\nTill: pmm@example.com\nÄmne: Lokalt test\n\nKälltext`);
  assert.equal(parsed.original.sender.value?.emailNormalized, "anna@example.se");
  assert.equal(parsed.original.subject.value, "Lokalt test");
});

test("missing boundary stays uncertain and does not invent source metadata", () => {
  const parsed = parseForwardedEmail("A body without a forwarded header block.");
  assert.equal(parsed.boundary.type, null);
  assert.equal(parsed.original.sender.value, null);
  assert.equal(parsed.original.subject.value, null);
  assert.ok(parsed.overallConfidence < 0.4);
  assert.equal(parsed.warnings[0]?.code, "FORWARD_BOUNDARY_NOT_FOUND");
});

test("deduplication fingerprints are stable and user scoped", async () => {
  const input = { userId: "one", subject: "Subject", sender: "a@example.com", sentAt: "2026-08-03T10:00:00Z", bodyText: "Body" };
  const first = await createDeduplicationFingerprint(input);
  const repeated = await createDeduplicationFingerprint(input);
  const anotherUser = await createDeduplicationFingerprint({ ...input, userId: "two" });
  assert.equal(first, repeated);
  assert.notEqual(first, anotherUser);
  assert.equal(first.length, 64);
});

test("source hashing and attachment filename sanitization are deterministic", async () => {
  assert.equal(await sha256("source"), await sha256("source"));
  assert.equal(sanitizeFilename("../../Q3 plan<script>.pdf"), "Q3 plan_script_.pdf");
  assert.equal(sanitizeFilename(".."), "attachment");
});

function rawLink(url: string, label = ""): EmailIntakeRawLink {
  return { url, label, trackedParameters: [] };
}

test("redactLinksForAnalysis replaces every occurrence of a link's own URL with a stable placeholder", () => {
  const trackingUrl = "https://info.tangelo-software.com/e3t/Ctc/DN+113/d168fW04/VWrCZt6BfW-LW1rZsN_65-pvWW3Dl4Sm5yf3B9MyCDn25nR32W8wM7ks6lZ3pGW2-vcpf1jD9jz";
  const body = `Read more here: ${trackingUrl}\n\nAnd again here: ${trackingUrl}\n\nA new enterprise pricing tier was introduced.`;
  const { text, placeholders } = redactLinksForAnalysis(body, [rawLink(trackingUrl, "Read more")]);
  assert.doesNotMatch(text, /info\.tangelo-software\.com\/e3t/);
  assert.match(text, /\[link 1: info\.tangelo-software\.com\]/);
  // both occurrences collapse to the same placeholder
  assert.equal(text.match(/\[link 1: info\.tangelo-software\.com\]/g)?.length, 2);
  assert.equal(placeholders.get("[link 1: info.tangelo-software.com]"), trackingUrl);
  // prose text untouched, including the sentence with no link
  assert.match(text, /A new enterprise pricing tier was introduced\./);
});

test("redactLinksForAnalysis leaves the body untouched when a link never appears in it", () => {
  const body = "Plain text with no links at all.";
  const { text, placeholders } = redactLinksForAnalysis(body, [rawLink("https://example.com/never-appears")]);
  assert.equal(text, body);
  assert.equal(placeholders.size, 0);
});

test("redactLinksForAnalysis indexes placeholders to match link order, for multiple distinct links", () => {
  const first = "https://example.com/pricing?utm_source=newsletter";
  const second = "https://example.com/blog/launch?utm_source=newsletter";
  const body = `Pricing: ${first}\nBlog post: ${second}`;
  const { text } = redactLinksForAnalysis(body, [rawLink(first), rawLink(second)]);
  assert.match(text, /Pricing: \[link 1: example\.com\]/);
  assert.match(text, /Blog post: \[link 2: example\.com\]/);
});
