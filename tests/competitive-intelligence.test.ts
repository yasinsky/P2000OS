import assert from "node:assert/strict";
import test from "node:test";
import {
  acquirePublicDocument,
  robotsAllowsPath,
  SourceAcquisitionError,
} from "../lib/competitive-intelligence/collection";
import {
  classifyEvidenceText,
  extractHtmlDocument,
  normalizeEvidenceText,
  sha256,
} from "../lib/competitive-intelligence/content";
import { validateStructuredAnalysisOutput } from "../lib/competitive-intelligence/analysis-output";
import {
  compareRankedInsights,
  rankInsight,
  recencyScore,
} from "../lib/competitive-intelligence/ranking";
import type { CiEvidenceDetail } from "../lib/competitive-intelligence/types";
import {
  normalizePublicUrl,
  slugifyCompany,
} from "../lib/competitive-intelligence/validation";

test("public URL validation normalizes safe URLs and blocks local destinations", () => {
  assert.equal(
    normalizePublicUrl("HTTPS://Example.com:443/news#section"),
    "https://example.com/news",
  );
  for (const value of [
    "file:///etc/passwd",
    "http://localhost:8787",
    "http://127.0.0.1",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.2",
    "http://[::1]",
    "https://user:password@example.com",
  ]) {
    assert.throws(() => normalizePublicUrl(value));
  }
});

test("company slugs are stable and bounded", () => {
  assert.equal(slugifyCompany("  Åcme / Europe AB  "), "acme-europe-ab");
  assert.ok(slugifyCompany("A".repeat(200)).length <= 72);
});

test("HTML extraction removes executable and navigational noise", () => {
  const result = extractHtmlDocument(`
    <html lang="en"><head><title>Product launch</title><style>.x{}</style></head>
    <body><nav>Skip me</nav><main><h1>New platform</h1><p>Available today &amp; built for teams.</p>
    <script>steal()</script></main></body></html>
  `);
  assert.equal(result.title, "Product launch");
  assert.equal(result.language, "en");
  assert.match(result.text, /New platform/);
  assert.match(result.text, /today & built/);
  assert.doesNotMatch(result.text, /Skip me|steal/);
});

test("normalization and hashes are deterministic", async () => {
  const first = normalizeEvidenceText("Launch\r\n\r\n\r\n  New   plan ");
  const second = normalizeEvidenceText("Launch\n\n New plan");
  assert.equal(first, second);
  assert.equal(await sha256(first), await sha256(second));
});

test("controlled deterministic classification never invents categories", () => {
  const categories = classifyEvidenceText(
    "We launched a new pricing tier, announced a partnership, and published a customer case study.",
  );
  assert.deepEqual(
    categories.map((item) => item.slug),
    ["pricing", "packaging", "audience", "launch", "partnership", "customer-story"],
  );
});

test("robots policy selects the longest matching rule", () => {
  const robots = `
    User-agent: *
    Disallow: /private
    Allow: /private/public
  `;
  assert.equal(robotsAllowsPath(robots, "/news"), true);
  assert.equal(robotsAllowsPath(robots, "/private/report"), false);
  assert.equal(robotsAllowsPath(robots, "/private/public/report"), true);
});

test("source acquisition validates redirects and extracts bounded HTML", async () => {
  const responses = [
    new Response("User-agent: *\nAllow: /", { status: 200 }),
    new Response(null, { status: 302, headers: { location: "https://www.example.com/news" } }),
    new Response("<html lang=en><title>News</title><main>Launch announcement</main></html>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        etag: "\"v1\"",
      },
    }),
  ];
  const requested: string[] = [];
  const document = await acquirePublicDocument("https://example.com/start", {
    fetcher: async (input) => {
      requested.push(String(input));
      return responses.shift()!;
    },
  });
  assert.equal(document.status, "captured");
  assert.equal(document.finalUrl, "https://www.example.com/news");
  assert.equal(document.title, "News");
  assert.match(document.normalizedContent, /Launch announcement/);
  assert.equal(document.etag, "\"v1\"");
  assert.equal(requested.length, 3);
});

test("source acquisition rejects unsupported content types without reading bodies", async () => {
  const responses = [
    new Response("", { status: 404 }),
    new Response("binary", {
      status: 200,
      headers: { "content-type": "application/pdf" },
    }),
  ];
  await assert.rejects(
    acquirePublicDocument("https://example.com/report.pdf", {
      fetcher: async () => responses.shift()!,
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError &&
      error.code === "UNSUPPORTED_CONTENT_TYPE",
  );
});

test("ranking is clamped, reproducible for an injected clock, and tie-broken stably", () => {
  const now = new Date("2026-07-28T12:00:00.000Z");
  const ranked = rankInsight({
    strategicImportance: 120,
    relevance: 80,
    confidence: 75,
    evidenceQuality: 90,
    novelty: -5,
    retrievedAt: "2026-07-25T12:00:00.000Z",
    feedback: 55,
  }, now);
  assert.equal(ranked.strategicImportance, 100);
  assert.equal(ranked.novelty, 0);
  assert.equal(ranked.recency, 100);
  assert.equal(ranked.policyVersion, "1.0.0");
  assert.deepEqual(ranked, rankInsight({
    strategicImportance: 120,
    relevance: 80,
    confidence: 75,
    evidenceQuality: 90,
    novelty: -5,
    retrievedAt: "2026-07-25T12:00:00.000Z",
    feedback: 55,
  }, now));
  assert.equal(recencyScore("2024-01-01", now), 5);
  const rows = [
    { id: "b", finalScore: 80, generatedAt: "2026-01-01" },
    { id: "a", finalScore: 80, generatedAt: "2026-01-01" },
  ].sort(compareRankedInsights);
  assert.deepEqual(rows.map((row) => row.id), ["a", "b"]);
});

function evidenceFixture(): CiEvidenceDetail {
  return {
    id: "evidence-1",
    companyId: "company-1",
    companyName: "Acme",
    sourceId: null,
    versionNumber: 1,
    title: "Acme launches a new tier",
    originalUrl: "https://example.com/launch",
    canonicalUrl: "https://example.com/launch",
    mediaType: "text/plain",
    publishedAt: "2026-07-20",
    retrievedAt: "2026-07-21T00:00:00Z",
    normalizedHash: "normalized",
    originalHash: "original",
    duplicateOfId: null,
    previousEvidenceId: null,
    processingStatus: "deterministic_completed",
    categories: ["Pricing", "Launch"],
    author: null,
    language: "en",
    originalContent: "Acme launched a new enterprise pricing tier for security teams.",
    normalizedContent: "Acme launched a new enterprise pricing tier for security teams.",
    metadata: {},
    sourceLabel: null,
    checks: [],
    stages: [],
  };
}

test("AI output validation requires exact stored evidence IDs and excerpts", () => {
  const valid = {
    companyOverview: {
      summary: "Acme expanded its enterprise offer.",
      topFacts: [{
        statement: "Acme launched a new pricing tier.",
        evidenceId: "evidence-1",
        excerpt: "launched a new enterprise pricing tier",
      }],
    },
    insights: [{
      title: "Acme moves upmarket",
      summary: "The new tier targets enterprise security buyers.",
      categories: ["pricing", "audience"],
      strategicImportance: 80,
      relevance: 85,
      confidence: 90,
      novelty: 70,
      evidenceQuality: 85,
      facts: [{
        statement: "A new enterprise pricing tier was launched.",
        evidenceId: "evidence-1",
        excerpt: "new enterprise pricing tier",
      }],
      observations: ["Enterprise is explicit."],
      assumptions: ["Packaging details may evolve."],
      implications: ["Review enterprise differentiation."],
      risks: ["Competitive pressure may rise."],
      opportunities: ["Clarify security proof points."],
      recommendedActions: ["Audit the current enterprise narrative."],
      rationale: "The evidence explicitly connects enterprise pricing and security.",
      evidenceRefs: [{
        evidenceId: "evidence-1",
        excerpt: "enterprise pricing tier for security teams",
        claim: "Acme is packaging for enterprise security teams.",
      }],
    }],
  };
  assert.ok(validateStructuredAnalysisOutput(valid, evidenceFixture()));
  assert.equal(
    validateStructuredAnalysisOutput({
      ...valid,
      insights: [{
        ...valid.insights[0],
        evidenceRefs: [{
          evidenceId: "unknown",
          excerpt: "enterprise pricing tier",
          claim: "Unsupported",
        }],
      }],
    }, evidenceFixture()),
    null,
  );
  assert.equal(
    validateStructuredAnalysisOutput({
      ...valid,
      insights: [{
        ...valid.insights[0],
        evidenceRefs: [{
          evidenceId: "evidence-1",
          excerpt: "words not present in the stored source",
          claim: "Unsupported",
        }],
      }],
    }, evidenceFixture()),
    null,
  );
});
