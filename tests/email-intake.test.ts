import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import { Miniflare } from "miniflare";
import {
  createDeduplicationFingerprint,
  normalizeEmailAddress,
  parseEmailParticipant,
  parseForwardedEmail,
  sanitizeFilename,
  sha256,
} from "../lib/email-intake/parser";
import { redactLinksForAnalysis } from "../lib/email-intake/link-redaction";
import { classifyEmailLink, classifyResolvedLink, extractLinksFromHtml, isBrowserPreviewLabel } from "../supabase/functions/_shared/link-evidence.ts";
import { resolveStoredCompanyMatch } from "../lib/email-intake/company-match";
import { extractCampaignSignals } from "../lib/email-intake/link-signals";
import {
  selectCompletedAnalysisOutput,
  selectCompletedAnalysis,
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

test("classifyResolvedLink routes map/directions destinations to utility, not the content catch-all", () => {
  assert.equal(
    classifyResolvedLink("https://www.google.com/maps/search/Roholmsvej+10F?entry=gmail&source=g"),
    "utility",
  );
  assert.equal(classifyResolvedLink("https://maps.apple.com/?q=Roholmsvej+10F"), "utility");
  assert.equal(classifyResolvedLink("https://goo.gl/maps/abc123"), "utility");
  // A plain google.com link with no /maps path is still ordinary content
  // (e.g. a Google Doc or Workspace link), not every google.com host.
  assert.equal(classifyResolvedLink("https://www.google.com/search?q=acme"), "content");
});

test("classifyResolvedLink still recognizes social and tracking destinations alongside the new utility bucket", () => {
  assert.equal(classifyResolvedLink("https://www.instagram.com/p/abc123/"), "social");
  assert.equal(classifyResolvedLink("https://www.linkedin.com/company/tangelo-software/"), "social");
  assert.equal(classifyEmailLink({ url: "https://linkedin.com/in/jane-doe", label: "LinkedIn" }), "social");
  assert.equal(classifyResolvedLink("https://click.example.com/wf/click?upn=abc"), "tracking");
  assert.equal(classifyResolvedLink("https://www.acme-widgets.com/whitepaper"), "content");
});

test("HTML link extraction uses a linked image's alt text as its label", () => {
  const [link] = extractLinksFromHtml(
    '<a href="https://www.linkedin.com/company/tangelo-software"><img src="linkedin.png" alt="LinkedIn"></a>',
    "",
  );
  assert.equal(link.label, "LinkedIn");
});

test("campaign signals retain useful UTM context and exclude opaque click IDs", () => {
  assert.deepEqual(
    extractCampaignSignals("https://tangelo-software.com/?utm_campaign=11170973-WEBCTA%20-%20Website%20CTAs&utm_medium=email&_hsenc=secret"),
    [
      { key: "utm_medium", label: "Medium", value: "email" },
      { key: "utm_campaign", label: "Campaign", value: "11170973-WEBCTA - Website CTAs" },
    ],
  );
});

test("saved company matches rebind only to one unambiguous active company name", () => {
  const stored = { companyId: "remote-id", companyName: " Tangelo ", confidence: 0.9 };
  assert.deepEqual(resolveStoredCompanyMatch(stored, [
    { id: "local-id", name: "Tangelo", websiteUrl: "https://tangelo-software.com" },
  ]), { companyId: "local-id", companyName: "Tangelo", confidence: 0.9 });
  assert.equal(resolveStoredCompanyMatch(stored, [
    { id: "one", name: "Tangelo", websiteUrl: null },
    { id: "two", name: "tangelo", websiteUrl: null },
  ]), null);
  assert.deepEqual(resolveStoredCompanyMatch(stored, [
    { id: "current", name: "Tangelo Software", websiteUrl: "https://tangelo-software.com" },
  ], "news@updates.tangelo-software.com"), {
    companyId: "current", companyName: "Tangelo Software", confidence: 0.9,
  });
});

test("classifyResolvedLink routes scheduling/booking destinations to utility", () => {
  assert.equal(classifyResolvedLink("https://calendar.app.google/cJAmcGUxMoHm3RtW8"), "utility");
  assert.equal(
    classifyResolvedLink("https://calendar.google.com/calendar/appointments/schedules/AcZ123"),
    "utility",
  );
  assert.equal(classifyResolvedLink("https://calendly.com/acme/intro-call"), "utility");
});

test("isBrowserPreviewLabel recognizes common ESP phrasing for the rendered-page link", () => {
  assert.equal(isBrowserPreviewLabel("View in browser"), true);
  assert.equal(isBrowserPreviewLabel("Trouble viewing this email?"), true);
  assert.equal(isBrowserPreviewLabel("View this email online"), true);
  assert.equal(isBrowserPreviewLabel("Learn more"), false);
  assert.equal(isBrowserPreviewLabel(null), false);
});

test("classifyEmailLink recognizes Instagram, map, and scheduling destinations by shape before any fetch, instead of leaving them unclassified or tracking", () => {
  assert.equal(
    classifyEmailLink({ url: "https://www.instagram.com/p/Db-Y463MJ35/", label: null }),
    "social",
  );
  assert.equal(
    classifyEmailLink({ url: "https://www.google.com/maps/search/100+Barangaroo+Avenue,+Sydney?entry=gmail&source=g", label: "100 Barangaroo Avenue, Sydney" }),
    "utility",
  );
  assert.equal(
    classifyEmailLink({ url: "https://calendar.app.google/cJAmcGUxMoHm3RtW8", label: "Book a meeting with me" }),
    "utility",
  );
});

test("classifyEmailLink leaves a labeled 'View in browser' link unclassified even when its URL is shaped exactly like the surrounding ESP click-tracking redirects", () => {
  // Same info./e3t/ shape a Pardot-style ESP uses for every link in the
  // template, including this one -- the label is what keeps it out of the
  // permanent "tracking" bucket so Sequence 2 gets a chance to resolve it.
  const trackingShapedViewInBrowser = {
    url: "https://info.tangelo-software.com/e3t/Ctc/DN+113/d168fW04/VWrCZt6BfW-Lw1rZsN_65-pvWW3Dl4Sm5yf3B9MyCDn25nR32W8wM7ks6lZ3pGW2",
    label: "View in browser",
  };
  assert.equal(classifyEmailLink(trackingShapedViewInBrowser), "unclassified");
  // The exact same host/path shape with an ordinary content label is still
  // (correctly, for now) shape-classified tracking -- Sequence 2's widened
  // resolution scope is what recovers it, not this function.
  assert.equal(
    classifyEmailLink({ url: trackingShapedViewInBrowser.url, label: "Learn more" }),
    "tracking",
  );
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
// the plain-text fallback remains wired. Runtime regressions below exercise
// capture, redaction, and repeated confirmation against the actual modules.
test("match-company/decision route gates the richer capture on a completed analysis and preserves the plain-text fallback", async () => {
  // The confirmation body moved to lib/email-intake/company-confirmation.ts so
  // the bulk triage bar and the detail page confirm identically.
  const source = await readFile("lib/email-intake/company-confirmation.ts", "utf8");
  assert.match(source, /import \{ selectCompletedAnalysis \} from "\.\/ci-projection";/);
  assert.match(source, /const completedAnalysis = selectCompletedAnalysis\(\s*await repository\.listAnalyses\(email\.id, \{ completedOnly: true \}\),?\s*\);/);
  assert.match(source, /completedAnalysis\?\.output\s*\n?\s*\? await ciService\.captureEmailIntelligence\(/);
  assert.match(
    source,
    /: await ciService\.capturePlainText\(\{\s*companyId: companyTarget\.companyId,\s*title: email\.subject \|\| "Forwarded email",\s*content: email\.bodyText \|\| "",\s*author: email\.originalSenderName \|\| email\.originalSenderEmail \|\| undefined,\s*emailId: email\.id,\s*\}\);/,
  );
  const routeSource = await readFile(
    "app/api/v1/email-intake/emails/[emailId]/match-company/decision/route.ts",
    "utf8",
  );
  assert.match(routeSource, /import \{ confirmCompanyMatch \} from "@\/lib\/email-intake\/company-confirmation";/);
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
  assert.match(source, /const \{ evidenceId \} = await getCompetitiveIntelligenceService\(\)\.captureEmailIntelligence\(/);
  assert.match(source, /\} catch \(ciError\) \{/);
  assert.match(source, /return NextResponse\.json\(result\);/);
});

test("completed analysis selection handles unordered history, empty completed rows, and does not mutate history", () => {
  const output = emailIntelligenceAnalysis();
  const history = [
    { id: "old", version: 1, status: "completed" as const, output },
    { id: "missing", version: 5, status: "completed" as const, output: null },
    { id: "latest", version: 3, status: "completed" as const, output },
    { id: "failed", version: 4, status: "unresolved" as const, output: null },
  ];
  const before = history.map((item) => item.id);
  assert.equal(selectCompletedAnalysis(history)?.id, "latest");
  assert.equal(selectCompletedAnalysisOutput(history), output);
  assert.deepEqual(history.map((item) => item.id), before);
});

test("rich email projection retains every intelligence layer and redacts nested tracking URLs without changing raw evidence", () => {
  const url = "https://click.example.com/track?token=private-tracking-token";
  const analysis = emailIntelligenceAnalysis();
  analysis.rawExtraction.links = [rawLink(url)];
  analysis.executiveBrief.uncertainty = `See ${url}`;
  analysis.businessInterpretation.campaign.callToAction.value = `Read ${url}`;
  analysis.evidenceObjects[0].supportingQuote += ` ${url}`;
  analysis.evidenceObjects[0].sourceParagraph += ` ${url}`;
  analysis.narrative.whatChanged += ` ${url}`;
  analysis.knowledgeGraph.nodes[0].label += ` ${url}`;
  const content = renderEmailIntelligenceEvidenceContent(analysis);
  const metadata = buildEmailIntelligenceEvidenceMetadata(analysis, { emailId: "email-1", analysisId: "analysis-1" });
  assert.match(content, /New enterprise tier/);
  assert.match(content, /Claim: explicit; confidence: 0.95/);
  assert.match(content, /Stated uncertainty:/);
  assert.equal(metadata.emailId, "email-1");
  assert.equal(metadata.analysisId, "analysis-1");
  for (const key of ["executiveBrief", "businessInterpretation", "evidenceObjects", "narrative", "knowledgeGraph"] as const) {
    assert.ok(metadata[key]);
  }
  assert.equal(metadata.executiveBrief.whatHappened, analysis.executiveBrief.whatHappened);
  assert.doesNotMatch(content + JSON.stringify(metadata), /private-tracking-token|https:\/\//);
  assert.match(JSON.stringify(metadata), /\[link 1: click.example.com\]/);
  assert.equal(analysis.rawExtraction.links[0].url, url);
  assert.match(analysis.evidenceObjects[0].supportingQuote, /private-tracking-token/);
});

test("email capture is idempotent under concurrent retries in real D1, preserves new analyses, and redacts the plain-text fallback", async () => {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    // Use the released evidence schema and immutable-row triggers.
    for (const sql of (await readFile("drizzle/0004_competitive_intelligence.sql", "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
    for (const sql of (await readFile("drizzle/0016_industry_governance_analysis.sql", "utf8")).split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
    await db.prepare("INSERT INTO ci_companies (id, name, slug) VALUES ('company-1', 'Acme', 'acme'), ('company-2', 'Other', 'other')").run();
    const { D1CompetitiveIntelligenceRepository } = loadServerModule<typeof import("../lib/competitive-intelligence/repository")>(
      "lib/competitive-intelligence/repository.ts", { "cloudflare:workers": { env: {} } },
    );
    const repository = new D1CompetitiveIntelligenceRepository(db as unknown as D1Database);
    // Company profile fields are outside this schema-focused test.
    repository.getCompany = async (id) => ({ id, category: "competitor" } as never);
    const Service = loadCiService();
    const service = new Service({ repository });
    const input = {
      companyId: "company-1", emailId: "email-1", analysisId: "analysis-1", subject: "Pricing update",
      originalSenderName: "Acme", originalSenderEmail: "news@example.com", publishedAt: null,
      analysis: emailIntelligenceAnalysis(),
    };
    const repeated = await Promise.all(Array.from({ length: 4 }, () => service.captureEmailIntelligence(input)));
    assert.equal(new Set(repeated.map((result) => result.evidenceId)).size, 1);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence").first<{ n: number }>())?.n, 1);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_processing_runs").first<{ n: number }>())?.n, 1);
    const next = await service.captureEmailIntelligence({ ...input, analysisId: "analysis-2" });
    assert.notEqual(next.evidenceId, repeated[0].evidenceId);
    const otherCompany = await service.captureEmailIntelligence({ ...input, companyId: "company-2" });
    assert.notEqual(otherCompany.evidenceId, repeated[0].evidenceId);
    const fallback = {
      companyId: "company-1", emailId: "email-2", title: "Forwarded email",
      content: "New pricing. https://click.example.com/track?token=secret-retry-token",
    };
    const first = await service.capturePlainText(fallback);
    const second = await service.capturePlainText(fallback);
    assert.equal(first.evidenceId, second.evidenceId);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM ci_evidence").first<{ n: number }>())?.n, 4);
    const stored = await db.prepare("SELECT original_content, metadata_json FROM ci_evidence WHERE id = ?").bind(first.evidenceId).first<{ original_content: string; metadata_json: string }>();
    assert.doesNotMatch(JSON.stringify(stored), /secret-retry-token|https:\/\//);
    assert.match(stored!.original_content, /New pricing/);
    const rich = await db.prepare("SELECT metadata_json FROM ci_evidence WHERE id = ?").bind(next.evidenceId).first<{ metadata_json: string }>();
    const metadata = JSON.parse(rich!.metadata_json);
    assert.equal(metadata.analysisId, "analysis-2");
    assert.deepEqual(metadata.executiveBrief, input.analysis.executiveBrief);
    assert.deepEqual(metadata.businessInterpretation, input.analysis.businessInterpretation);
    await assert.rejects(db.prepare("UPDATE ci_evidence SET title = 'changed' WHERE id = ?").bind(next.evidenceId).run(), /immutable/);
  } finally {
    await mf.dispose();
  }
});

test("confirmation route projects the latest completed analysis or plain text and still rejects unauthorized requests", async () => {
  const output = emailIntelligenceAnalysis();
  let analyses: Array<{ id: string; version: number; status: "completed" | "unresolved"; output: EmailIntakeAnalysisOutput | null }> = [
    { id: "older", version: 1, status: "completed", output },
    { id: "failed", version: 4, status: "unresolved", output: null },
    { id: "newest", version: 3, status: "completed", output },
  ];
  const captures: Array<Record<string, unknown>> = [];
  const decisions: unknown[][] = [];
  const matches: unknown[][] = [];
  const feedbackEvents: string[] = [];
  let captureFails = false;
  const repository = {
    authenticated: true,
    getEmail: async () => ({ id: "email-1", subject: "Subject", bodyText: "Body", matchedCompany: { companyId: "remote-company", companyName: "Acme", confidence: 0.9, status: "suggested" } }),
    listAnalyses: async (_id: string, options: { completedOnly: boolean }) => { assert.equal(options.completedOnly, true); return analyses; },
    decideCompanyMatch: async (...args: unknown[]) => { decisions.push(args); },
    setCompanyMatch: async (...args: unknown[]) => { matches.push(args); },
    recordFeedbackEvent: async (input: { eventType: string }) => { feedbackEvents.push(input.eventType); },
  };
  const confirmation = loadServerModule<typeof import("../lib/email-intake/company-confirmation")>(
    "lib/email-intake/company-confirmation.ts", {
      "./ci-projection": { selectCompletedAnalysis },
      "@/lib/competitive-intelligence/repository": { getCiRepository: () => ({ listCompanies: async () => [
        { id: "company-1", name: "Acme", websiteUrl: "https://acme.example" },
      ] }) },
      "@/lib/competitive-intelligence/service": { getCompetitiveIntelligenceService: () => ({
        captureEmailIntelligence: async (input: Record<string, unknown>) => {
          if (captureFails) throw new Error("empty framework 500 regression");
          captures.push(input);
          return { evidenceId: "rich" };
        },
        capturePlainText: async (input: Record<string, unknown>) => {
          if (captureFails) throw new Error("empty framework 500 regression");
          captures.push(input);
          return { evidenceId: "plain" };
        },
      }) },
    },
  );
  const route = loadServerModule<typeof import("../app/api/v1/email-intake/emails/[emailId]/match-company/decision/route")>(
    "app/api/v1/email-intake/emails/[emailId]/match-company/decision/route.ts", {
      "next/server": { NextResponse: Response },
      "@/lib/email-intake/supabase-repository": { getSupabaseEmailIntakeRepository: async () => repository },
      "@/lib/email-intake/company-confirmation": confirmation,
    },
  );
  const confirm = () => route.POST(new Request("https://example.com", { method: "POST", body: JSON.stringify({ decision: "confirm" }) }), { params: Promise.resolve({ emailId: "email-1" }) });
  assert.deepEqual(await (await confirm()).json(), { status: "confirmed", evidenceId: "rich", enriched: true });
  assert.equal(captures[0].analysisId, "newest");
  assert.equal(captures[0].analysis, output);
  assert.equal(captures[0].emailId, "email-1");
  assert.equal(captures[0].companyId, "company-1");
  assert.deepEqual(matches, [["email-1", { companyId: "company-1", companyName: "Acme", confidence: 0.9 }]]);
  analyses = [];
  assert.equal((await (await confirm()).json()).evidenceId, "plain");
  assert.equal(captures[1].content, "Body");
  assert.equal(captures[1].emailId, "email-1");
  assert.deepEqual(decisions, [["email-1", "confirmed", "rich"], ["email-1", "confirmed", "plain"]]);
  assert.deepEqual(feedbackEvents, ["match_confirmed", "match_confirmed"]);
  captureFails = true;
  const failed = await confirm();
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "The company match could not be added as evidence." });
  captureFails = false;
  repository.authenticated = false;
  assert.equal((await confirm()).status, 401);
  assert.equal(captures.length, 2);
});

test("regeneration refreshes the confirmed evidence link, preserves successful analysis on CI failure, and rechecks dismissal", async () => {
  const output = emailIntelligenceAnalysis();
  const result = { status: "completed", analysisId: "analysis-2", output };
  let status = "confirmed";
  let captureFails = false;
  let captures = 0;
  const updates: string[][] = [];
  const repository = {
    getEmail: async () => ({ id: "email-1", subject: "Subject", matchedCompany: { companyId: "company-1", status } }),
    updateConfirmedCompanyEvidence: async (...args: string[]) => { updates.push(args); },
  };
  const route = loadServerModule<typeof import("../app/api/v1/email-intake/emails/[emailId]/analysis/route")>(
    "app/api/v1/email-intake/emails/[emailId]/analysis/route.ts", {
      "next/server": { NextResponse: Response },
      "@/lib/email-intake/analysis": { regenerateEmailAnalysis: async () => result },
      "@/lib/email-intake/review-service": { getAuthenticatedEmailReviewRepository: async () => repository, EmailReviewError: class extends Error {} },
      "@/lib/email-intake/ci-projection": { shouldCaptureEmailIntelligence },
      "@/lib/competitive-intelligence/service": { getCompetitiveIntelligenceService: () => ({ captureEmailIntelligence: async (input: Record<string, unknown>) => {
        captures++;
        assert.equal(input.analysisId, "analysis-2");
        if (captureFails) throw new Error("D1 unavailable");
        return { evidenceId: "evidence-2" };
      } }) },
    },
  );
  const regenerate = () => route.POST(new Request("https://example.com", { method: "POST" }), { params: Promise.resolve({ emailId: "email-1" }) });
  assert.equal((await regenerate()).status, 200);
  assert.deepEqual(updates, [["email-1", "company-1", "evidence-2"]]);
  captureFails = true;
  assert.deepEqual(await (await regenerate()).json(), result);
  assert.equal(updates.length, 1);
  status = "dismissed";
  assert.equal((await regenerate()).status, 200);
  assert.equal(captures, 2);
  let reads = 0;
  repository.getEmail = async () => ({ id: "email-1", subject: "Subject", matchedCompany: { companyId: "company-1", status: ++reads === 1 ? "confirmed" : "dismissed" } });
  assert.equal((await regenerate()).status, 200);
  assert.equal(captures, 2);
});

test("completed-only repository history finds usable analysis behind more than five failed retries and remains owner scoped", async () => {
  const output = emailIntelligenceAnalysis();
  const base = { email_id: "email-1", user_id: "owner", schema_version: "email-ci-schema-v2", generated_at: "2026-09-16" };
  const rows: Array<Record<string, unknown>> = [
    { ...base, id: "completed", version: 1, status: "completed", output },
    ...Array.from({ length: 8 }, (_, index) => ({ ...base, id: `failed-${index}`, version: index + 2, status: "unresolved", output: null })),
    { ...base, id: "another-owner", user_id: "other", version: 20, status: "completed", output },
  ];
  const client = { from: () => {
    let filtered = [...rows];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filtered = filtered.filter((row) => row[key] === value); return query; },
      not: (key: string, _operator: string, value: unknown) => { filtered = filtered.filter((row) => row[key] !== value); return query; },
      order: () => { filtered.sort((a, b) => Number(b.version) - Number(a.version)); return query; },
      limit: async (count: number) => ({ data: filtered.slice(0, count), error: null }),
    };
    return query;
  } };
  const { SupabaseEmailIntakeRepository } = loadServerModule<typeof import("../lib/email-intake/supabase-repository")>(
    "lib/email-intake/supabase-repository.ts", { "@/lib/supabase/server": {}, "@/lib/monitoring": {} },
  );
  const repository = new SupabaseEmailIntakeRepository(client as never, "owner");
  assert.equal(selectCompletedAnalysis(await repository.listAnalyses("email-1")), null);
  const completed = selectCompletedAnalysis(await repository.listAnalyses("email-1", { completedOnly: true }));
  assert.equal(completed?.id, "completed");
  assert.equal(completed?.output, output);
});
