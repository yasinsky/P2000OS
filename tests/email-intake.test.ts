import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
import {
  selectCompletedAnalysisOutput,
  shouldCaptureEmailIntelligence,
} from "../lib/email-intake/ci-projection";
import {
  buildEmailIntelligenceEvidenceMetadata,
  renderEmailIntelligenceEvidenceContent,
} from "../lib/competitive-intelligence/email-intelligence-evidence";
import type {
  EmailIntakeAnalysis,
  EmailIntakeAnalysisOutput,
  EmailIntakeRawLink,
} from "../lib/email-intake/types";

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

function emailIntelligenceAnalysis(
  overrides: Partial<EmailIntakeAnalysisOutput> = {},
): EmailIntakeAnalysisOutput {
  return {
    executiveBrief: {
      whatHappened: "A pricing page update was announced.",
      whyItMatters: "It signals a new pricing tier for enterprise buyers.",
      genuinelyNew: "The enterprise tier is newly public.",
      whatToTrack: ["Enterprise tier adoption"],
      strategySignal: "The company is moving upmarket.",
      confidence: 0.88,
      uncertainty: null,
    },
    rawExtraction: {
      sender: "Acme", company: "Acme", campaignName: null, subject: "Pricing update",
      publicationDate: null, ctas: [], links: [], images: [], presenters: [],
      products: [], brands: ["Acme"], partnerCompanies: [], eventType: null,
      contentFormat: "Announcement", attachments: [],
    },
    businessInterpretation: {
      campaign: {
        campaignType: { value: "Pricing update", confidence: 0.8, uncertainty: null },
        primaryObjective: { value: "Upsell", confidence: 0.8, uncertainty: null },
        secondaryObjective: { value: null, confidence: 0.3, uncertainty: "Limited evidence." },
        targetAudience: { value: "Enterprise buyers", confidence: 0.8, uncertainty: null },
        expectedConversion: { value: "Sales contact", confidence: 0.7, uncertainty: null },
        callToAction: { value: null, confidence: 0.3, uncertainty: "Limited evidence." },
        businessStage: { value: "Growth", confidence: 0.7, uncertainty: null },
        marketingMotion: { value: "Sales-led", confidence: 0.7, uncertainty: null },
        expectedFollowUpSequence: { value: "Sales outreach", confidence: 0.7, uncertainty: null },
      },
      funnelStage: { value: "Consideration", confidence: 0.8, uncertainty: null },
      targetPersonas: [], targetIndustries: [], buyingCommittee: [],
      customerMaturity: { value: null, confidence: 0.3, uncertainty: "Limited evidence." },
      businessGoals: [], messagingStrategy: { value: "Emphasize scale", confidence: 0.8, uncertainty: null },
      positioningStrategy: { value: "Enterprise-ready", confidence: 0.8, uncertainty: null },
      competitiveNarrative: { value: "Moving upmarket", confidence: 0.8, uncertainty: null },
      likelyInternalKpi: { value: "Enterprise pipeline", confidence: 0.7, uncertainty: null },
    },
    evidenceObjects: [{
      evidenceType: "pricing_signal",
      normalizedTitle: "New enterprise tier",
      description: "A new enterprise pricing tier was introduced.",
      supportingQuote: "Introducing our new Enterprise tier.",
      confidence: 0.95,
      semanticTags: ["pricing", "enterprise"],
      sourceParagraph: "Introducing our new Enterprise tier.",
      extractedEntities: ["Enterprise tier"],
      claimNature: "explicit",
    }],
    narrative: {
      changeType: "first_observation",
      whatChanged: "This is the first observed pricing communication.",
      genuinelyNew: ["Enterprise tier"],
      reinforcedThemes: [],
      priorEmailIds: [],
      timeline: [],
      confidence: 0.9,
      uncertainty: null,
    },
    knowledgeGraph: {
      nodes: [{ id: "company-acme", type: "company", label: "Acme", confidence: 0.9 }],
      edges: [],
    },
    ...overrides,
  };
}

test("selectCompletedAnalysisOutput falls back to plain-text capture when there is no completed analysis", () => {
  assert.equal(selectCompletedAnalysisOutput([]), null);
  const allUnresolved: Pick<EmailIntakeAnalysis, "status" | "output">[] = [
    { status: "unresolved", output: null },
    { status: "unresolved", output: null },
  ];
  assert.equal(selectCompletedAnalysisOutput(allUnresolved), null);
});

test("selectCompletedAnalysisOutput picks the latest completed analysis, skipping unresolved versions on top", () => {
  const completed = emailIntelligenceAnalysis();
  // listAnalyses returns rows ordered version DESC: a later "unresolved"
  // retry sits above an earlier completed analysis and must be skipped.
  const analyses: Pick<EmailIntakeAnalysis, "status" | "output">[] = [
    { status: "unresolved", output: null },
    { status: "completed", output: completed },
    { status: "unresolved", output: null },
  ];
  assert.equal(selectCompletedAnalysisOutput(analyses), completed);
});

test("shouldCaptureEmailIntelligence only fires for a confirmed company match", () => {
  assert.equal(shouldCaptureEmailIntelligence(null), false);
  assert.equal(shouldCaptureEmailIntelligence(undefined), false);
  assert.equal(shouldCaptureEmailIntelligence({ status: "suggested" }), false);
  assert.equal(shouldCaptureEmailIntelligence({ status: "dismissed" }), false);
  assert.equal(shouldCaptureEmailIntelligence({ status: "confirmed" }), true);
});

test("renderEmailIntelligenceEvidenceContent renders the executive brief and every evidence-object quote", () => {
  const analysis = emailIntelligenceAnalysis({
    narrative: {
      changeType: "reinforcement",
      whatChanged: "The enterprise messaging reinforces last month's launch.",
      genuinelyNew: [],
      reinforcedThemes: ["Enterprise tier"],
      priorEmailIds: ["email-0"],
      timeline: [],
      confidence: 0.9,
      uncertainty: null,
    },
  });
  const content = renderEmailIntelligenceEvidenceContent(analysis);
  assert.match(content, /A pricing page update was announced\./);
  assert.match(content, /It signals a new pricing tier for enterprise buyers\./);
  assert.match(content, /"Introducing our new Enterprise tier\."/);
  assert.match(content, /reinforces last month's launch/);
});

test("renderEmailIntelligenceEvidenceContent omits the what-changed section for a first observation", () => {
  const content = renderEmailIntelligenceEvidenceContent(emailIntelligenceAnalysis());
  assert.doesNotMatch(content, /What changed since prior emails/);
});

test("buildEmailIntelligenceEvidenceMetadata carries the evidence objects, knowledge graph, and narrative", () => {
  const analysis = emailIntelligenceAnalysis();
  const metadata = buildEmailIntelligenceEvidenceMetadata(analysis);
  assert.equal(metadata.acquisition, "email_intelligence_extraction");
  assert.deepEqual(metadata.evidenceObjects, analysis.evidenceObjects);
  assert.deepEqual(metadata.knowledgeGraph, analysis.knowledgeGraph);
  assert.deepEqual(metadata.narrative, analysis.narrative);
});

// The two routes below import lib/competitive-intelligence/service.ts, whose
// module graph reaches into lib/competitive-intelligence/repository.ts and
// lib/ai-routing/service.ts, both of which import the Cloudflare-Workers-only
// "cloudflare:workers" module at the top level. That import throws
// ERR_UNSUPPORTED_ESM_URL_SCHEME under a plain Node test runner, so these
// route files cannot be imported directly here (matching the rest of this
// suite, which never imports service.ts or repository.ts for the same
// reason). Their branching logic is unit-tested above via the extracted
// selectCompletedAnalysisOutput/shouldCaptureEmailIntelligence predicates;
// these two tests verify by source inspection that the routes actually wire
// those predicates in as the sole gate for the richer capture path, and that
// the existing capturePlainText fallback call is preserved byte-for-byte.
test("match-company/decision route gates the richer capture on selectCompletedAnalysisOutput and preserves the plain-text fallback", async () => {
  const source = await readFile(
    "app/api/v1/email-intake/emails/[emailId]/match-company/decision/route.ts",
    "utf8",
  );
  assert.match(source, /import \{ selectCompletedAnalysisOutput \} from "@\/lib\/email-intake\/ci-projection";/);
  assert.match(source, /const completedAnalysisOutput = selectCompletedAnalysisOutput\(\s*await repository\.listAnalyses\(emailId\),?\s*\);/);
  assert.match(source, /completedAnalysisOutput\s*\n?\s*\? await ciService\.captureEmailIntelligence\(/);
  assert.match(
    source,
    /: await ciService\.capturePlainText\(\{\s*companyId: email\.matchedCompany\.companyId,\s*title: email\.subject \|\| "Forwarded email",\s*content: email\.bodyText \|\| "",\s*author: email\.originalSenderName \|\| email\.originalSenderEmail \|\| undefined,\s*\}\);/,
  );
});

test("analysis route only projects to CI evidence for a completed analysis on a confirmed match, and never fails the response on capture failure", async () => {
  const source = await readFile(
    "app/api/v1/email-intake/emails/[emailId]/analysis/route.ts",
    "utf8",
  );
  assert.match(source, /import \{ shouldCaptureEmailIntelligence \} from "@\/lib\/email-intake\/ci-projection";/);
  assert.match(
    source,
    /if \(result\.status === "completed" && shouldCaptureEmailIntelligence\(email\.matchedCompany\)\) \{/,
  );
  assert.match(source, /try \{\s*await getCompetitiveIntelligenceService\(\)\.captureEmailIntelligence\(/);
  assert.match(source, /\} catch \(ciError\) \{/);
  assert.match(source, /return NextResponse\.json\(result\);/);
});
