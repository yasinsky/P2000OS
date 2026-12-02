import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoreBreakdown } from "../components/competitive-intelligence-ui";
import { loadCiService, loadServerModule } from "./helpers/server-module";
import {
  acquirePublicDocument,
  createFirecrawlRenderer,
  EMAIL_LINK_CONTENT_LIMITS,
  fetchClassifiedContent,
  readBoundedBytes,
  resolveRedirectChain,
  robotsAllowsPath,
  SourceAcquisitionError,
} from "../lib/competitive-intelligence/collection";
import {
  classifyEvidenceText,
  extractHtmlDocument,
  normalizeEvidenceText,
  sha256,
} from "../lib/competitive-intelligence/content";
import {
  buildEvidenceAnalysisTaskOptions,
  validateStructuredAnalysisOutput,
} from "../lib/competitive-intelligence/analysis-output";
import {
  compareRankedInsights,
  rankInsight,
  recencyScore,
} from "../lib/competitive-intelligence/ranking";
import type { CiEvidenceDetail } from "../lib/competitive-intelligence/types";
import {
  normalizePublicUrl,
  companyProfile,
  isReviewedCompanyVersionCurrent,
  mergeCompanyProfileSuggestion,
  nextUpdatedAt,
  prepareCompanyProfileUpdate,
  slugifyCompany,
} from "../lib/competitive-intelligence/validation";

import {
  analyzeCompanyProfileEvidence,
  buildCompanyProfileEvidenceSpans,
  buildCompanyProfileScanOutputSchema,
  buildCompanyProfileScanInput,
  collectCompanyProfileDocuments,
  discoverCompanyProfileLinks,
  isCompanyIdentityAnchoredSource,
  resolveCompanyKnowledgeReview,
  resolveCompanyProfileReview,
  runCompanyProfileScan,
  validateCompanyProfileScanOutput,
  validateCompanyProfileScanOutputDetailed,
  type CompanyProfileScanRepository,
} from "../lib/competitive-intelligence/profile-scan";
import {
  parseSearchDiscoveryResponse,
  SearchDiscoveryError,
} from "../lib/competitive-intelligence/search-discovery";
import type {
  CiCompany,
  CiCompanyFieldSuggestion,
  CiCompanyKnowledgeCandidate,
  CiCompanyProfileScan,
} from "../lib/competitive-intelligence/types";
import type { AiReasoningRouter } from "../lib/ai-routing/router";
import type { UsageEventPayload } from "../lib/usage-schema";
import {
  chooseLogoUpdate,
  discoverLogoFromHtml,
  extractGovernanceMetadata,
  recognizedOrganisationDefaults,
  recognizeOrganisation,
} from "../lib/competitive-intelligence/recognition";
import {
  enforceActiveOrganisationLimit,
  isBulkScanEligible,
  latestSuccessfulUpdate,
  usefulEvidenceCounts,
} from "../lib/competitive-intelligence/portfolio";
import {
  assessBriefReadiness,
  buildInsufficientBrief,
} from "../lib/competitive-intelligence/brief-readiness";
import {
  isBriefNotReady,
  parseWhatChangedHeadlines,
  stripBriefSections,
} from "../lib/competitive-intelligence/stakeholder-brief";

test("scan reviews may rebase onto the explicitly reviewed latest company version", () => {
  const scanVersion = "2026-08-30T09:00:00.000Z";
  const latestVersion = "2026-08-31T10:00:00.000Z";
  assert.equal(
    isReviewedCompanyVersionCurrent(latestVersion, scanVersion, latestVersion),
    true,
  );
  assert.equal(
    isReviewedCompanyVersionCurrent(latestVersion, scanVersion, scanVersion),
    false,
  );
  assert.equal(
    isReviewedCompanyVersionCurrent(latestVersion, scanVersion, undefined),
    false,
  );
});

test("organisation migration assigns every existing company to competitors without reseeding organisations", async () => {
  const sql = await readFile(new URL("../drizzle/0014_organisation_categories_and_recognition.sql", import.meta.url), "utf8");
  assert.match(sql, /UPDATE `ci_companies`\s+SET `category` = 'competitor'/);
  assert.match(sql, /DEFAULT 'competitor' NOT NULL/);
  assert.doesNotMatch(sql, /INSERT\s+(?:OR IGNORE\s+)?INTO\s+`ci_companies`/i);
});

test("the active limits: 10 competitors, 5 regulators and industry bodies (D5)", () => {
  assert.doesNotThrow(() => enforceActiveOrganisationLimit("industry_governance", 4));
  assert.throws(
    () => enforceActiveOrganisationLimit("industry_governance", 5),
    (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "ACTIVE_COMPANY_LIMIT"),
  );
  assert.doesNotThrow(() => enforceActiveOrganisationLimit("competitor", 9));
  assert.throws(
    () => enforceActiveOrganisationLimit("competitor", 10),
    (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "ACTIVE_COMPANY_LIMIT"),
  );
});

test("portfolio scan eligibility and successful-update dates use monitoring state, not record creation", () => {
  assert.equal(isBulkScanEligible({ status: "active", scanState: "unscanned", websiteUrl: "https://example.com/" }), true);
  assert.equal(isBulkScanEligible({ status: "archived", scanState: "unscanned", websiteUrl: "https://example.com/" }), false);
  assert.equal(isBulkScanEligible({ status: "active", scanState: "failed", websiteUrl: "https://example.com/" }), false);
  assert.equal(latestSuccessfulUpdate("2026-08-01T00:00:00Z", "2026-08-04T00:00:00Z"), "2026-08-04T00:00:00Z");
  assert.equal(latestSuccessfulUpdate(null, null), null);
});

test("portfolio evidence chips remain category-specific, non-zero, and compact", () => {
  assert.deepEqual(usefulEvidenceCounts("competitor", { product: 3, pricing: 0, partnership: 2, publication: 8 }), [
    { slug: "product", count: 3 },
    { slug: "partnership", count: 2 },
  ]);
  assert.deepEqual(usefulEvidenceCounts("industry_governance", {
    publication: 5,
    "standards-guidance": 2,
    consultation: 1,
    affiliation: 4,
  }), [
    { slug: "publication", count: 5 },
    { slug: "standards-guidance", count: 2 },
    { slug: "consultation", count: 1 },
  ]);
});

test("official-site logo discovery prefers a declared touch icon and safely falls back", () => {
  assert.equal(
    discoverLogoFromHtml(`
      <link rel="icon" href="/favicon-32.png">
      <link rel="apple-touch-icon" href="/brand/apple.png">
    `, "https://example.org/about"),
    "https://example.org/brand/apple.png",
  );
  assert.equal(discoverLogoFromHtml("<html></html>", "https://example.org"), "https://example.org/favicon.ico");
});

test("automatic logo refresh never overwrites a manual logo", () => {
  assert.deepEqual(chooseLogoUpdate({
    currentUrl: "https://cdn.example.com/manual.png",
    currentSource: "manual",
    nextUrl: "https://example.com/favicon.ico",
    nextSource: "automatic",
  }), {
    logoUrl: "https://cdn.example.com/manual.png",
    logoSource: "manual",
    changed: false,
  });
  assert.equal(chooseLogoUpdate({ currentUrl: null, currentSource: null, nextUrl: null, nextSource: "automatic" }).logoUrl, null);
});

test("industry-governance recognition retains sourced relationships and official update locations", () => {
  const metadata = extractGovernanceMetadata(
    "The body is a member of Example Federation. It coordinates national bodies.",
    ["https://example.org/about/members", "https://example.org/publications/latest"],
    "2026-08-14T10:00:00.000Z",
  );
  assert.equal(metadata.relationships.length > 0, true);
  assert.equal(metadata.relationships[0].sourceUrl, "https://example.org/about/members");
  assert.deepEqual(metadata.updateSources.map((item) => item.sourceType), ["publications"]);
});

test("recognition supports confirmed manual websites, ambiguous matches, and provider failure", async () => {
  const manual = await recognizeOrganisation(
    { name: "Example Board", category: "industry_governance", websiteUrl: "https://board.example.org" },
    { fetcher: async () => new Response('<html><head><meta name="description" content="Standards board"><link rel="icon" href="/mark.png"></head></html>', { headers: { "content-type": "text/html" } }) },
  );
  assert.equal(manual.state, "matched");
  assert.equal(manual.candidates[0].logoUrl, "https://board.example.org/mark.png");

  const previousKey = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "fixture-key";
  try {
    const recognitionUsage: UsageEventPayload[] = [];
    const ambiguous = await recognizeOrganisation(
      { name: "Example", category: "competitor" },
      { fetcher: async (input) => String(input).includes("api.tavily.com")
        ? Response.json({ results: [
            { title: "Example", url: "https://example.com", content: "Official Example company" },
            { title: "Example", url: "https://example.net", content: "Official Example company" },
          ] })
        : new Response("<html><title>Example</title></html>", { headers: { "content-type": "text/html" } }),
        telemetry: { async reportUsageEvent(payload) { recognitionUsage.push(payload); return { ok: true }; } },
        id: () => "fixture-recognition",
      },
    );
    assert.equal(ambiguous.state, "ambiguous");
    assert.equal(ambiguous.candidates.length, 2);
    assert.equal(recognitionUsage[0].workflow, "organisation-recognition");
    assert.equal(recognitionUsage[0].usage.search_count, 1);

    const failed = await recognizeOrganisation(
      { name: "Example", category: "competitor" },
      { fetcher: async () => new Response("unavailable", { status: 503 }) },
    );
    assert.equal(failed.state, "failed");
  } finally {
    if (previousKey == null) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previousKey;
  }
});

test("two-stage creation defaults only confirmed recognition to an unscanned saved state", () => {
  const saved = recognizedOrganisationDefaults({
    category: "industry_governance",
    websiteUrl: "https://board.example.org",
    recognitionState: "confirmed",
    logoUrl: "https://board.example.org/mark.png",
  }, "2026-08-14T10:00:00.000Z");
  assert.equal(saved.category, "industry_governance");
  assert.equal(saved.scanState, "unscanned");
  assert.equal(saved.websiteValidatedAt, "2026-08-14T10:00:00.000Z");
  assert.equal(saved.logoSource, "automatic");
  assert.throws(() => recognizedOrganisationDefaults({ websiteUrl: "https://board.example.org" }, "2026-08-14T10:00:00.000Z"));
});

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
    new Response("User-agent: *\nAllow: /", { status: 200 }),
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
  assert.equal(requested.length, 4);
});

test("source acquisition preserves a redirect-required directory slash", async () => {
  const requested: string[] = [];
  const document = await acquirePublicDocument("https://example.com/solutions", {
    fetcher: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /", { status: 200 });
      }
      if (url === "https://example.com/solutions") {
        return new Response(null, {
          status: 308,
          headers: { location: "/solutions/" },
        });
      }
      return new Response(
        "<html><title>Solutions</title><main>Reporting platform</main></html>",
        { status: 200, headers: { "content-type": "text/html" } },
      );
    },
  });
  assert.equal(document.finalUrl, "https://example.com/solutions/");
  assert.equal(
    requested.filter((url) => url === "https://example.com/solutions").length,
    1,
  );
  assert.equal(requested.includes("https://example.com/solutions/"), true);
});

test("link resolution follows HTML redirects and preserves useful UTM context", async () => {
  const requested: string[] = [];
  const result = await resolveRedirectChain("https://info.example.com/e3t/wrapped", {
    renderer: null,
    preserveCampaignParameters: true,
    fetcher: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
      if (url.includes("/e3t/wrapped")) {
        return new Response(
          '<html><head><meta http-equiv="refresh" content="0; url=https://www.example.com/?utm_campaign=Launch%20Week&utm_medium=email&_hsenc=opaque"></head></html>',
          { headers: { "content-type": "text/html" } },
        );
      }
      return new Response("<html><main>Destination</main></html>", { headers: { "content-type": "text/html" } });
    },
  });
  assert.equal(result.finalUrl, "https://www.example.com/?utm_campaign=Launch+Week&utm_medium=email");
  assert.equal(requested.includes(result.finalUrl), true);
  assert.equal(result.redirectCount, 1);
});

test("link resolution uses HubSpot's explicit no-JavaScript redirect fallback", async () => {
  const requested: string[] = [];
  const result = await resolveRedirectChain("https://info.example.com/e3t/wrapped", {
    renderer: null,
    preserveCampaignParameters: true,
    fetcher: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
      if (url.includes("/e3t/wrapped")) {
        return new Response(
          '<html><body><h4>You\'re being redirected</h4><a href="https://info.example.com/events/public/v1/encoded/track/token?_jss=0&amp;utm_medium=email">click here</a></body></html>',
          { headers: { "content-type": "text/html" } },
        );
      }
      if (url.includes("/events/public/v1/encoded/track/")) {
        return new Response(null, { status: 302, headers: { location: "https://www.linkedin.com/company/acme/" } });
      }
      return new Response("<html>LinkedIn</html>", { headers: { "content-type": "text/html" } });
    },
  });
  assert.equal(result.finalUrl, "https://www.linkedin.com/company/acme/");
  assert.equal(requested.some((url) => url.includes("_jss=0") && url.includes("utm_medium=email")), true);
});

test("link resolution can accept a classified redirect target without fetching a robots-blocked destination", async () => {
  const requested: string[] = [];
  const result = await resolveRedirectChain("https://click.example.com/wrapped", {
    renderer: null,
    acceptRedirectTarget: (url) => url.includes("linkedin.com/company/"),
    fetcher: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
      return new Response(null, { status: 302, headers: { location: "https://www.linkedin.com/company/acme/" } });
    },
  });
  assert.equal(result.finalUrl, "https://www.linkedin.com/company/acme/");
  assert.equal(requested.some((url) => url.includes("linkedin.com")), false);
});

test("source acquisition uses the bounded renderer as the primary page transport", async () => {
  let rendererCalls = 0;
  let directPageCalls = 0;
  const document = await acquirePublicDocument("https://example.com/app", {
    fetcher: async (input) => {
      if (String(input).endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /", { status: 200 });
      }
      directPageCalls += 1;
      return new Response("<html><main>Direct page must remain disabled.</main></html>");
    },
    renderer: async (targetUrl) => {
      rendererCalls += 1;
      return {
        response: new Response(
          "<html><title>Rendered app</title><main>Rendered product intelligence with complete public page content.</main></html>",
          { headers: { "content-type": "text/html" } },
        ),
        finalUrl: targetUrl,
        providerCredits: 5,
      };
    },
  });
  assert.equal(rendererCalls, 1);
  assert.equal(directPageCalls, 0);
  assert.equal(document.transport, "firecrawl");
  assert.equal(document.providerCredits, 5);
  assert.match(document.normalizedContent, /Rendered product intelligence/);
});

test("primary rendered acquisition forwards conditional source headers", async () => {
  let request: import("../lib/competitive-intelligence/collection").RenderedPageRequest | undefined;
  const document = await acquirePublicDocument("https://example.com/empty", {
    fetcher: async (input) =>
      String(input).endsWith("/robots.txt")
        ? new Response("User-agent: *\nAllow: /", { status: 200 })
        : new Response("direct page must not run"),
    renderer: async (targetUrl, rendererRequest) => {
      request = rendererRequest;
      return {
        response: new Response(null, { status: 304 }),
        finalUrl: targetUrl,
        providerCredits: 5,
      };
    },
    etag: '"version-1"',
    lastModified: "Wed, 29 Jul 2026 10:00:00 GMT",
  });
  assert.equal(document.transport, "firecrawl");
  assert.equal(document.status, "unchanged");
  assert.equal(request?.etag, '"version-1"');
  assert.equal(request?.lastModified, "Wed, 29 Jul 2026 10:00:00 GMT");
});

test("primary rendered acquisition runs only after robots allow it", async () => {
  let rendererCalls = 0;
  const document = await acquirePublicDocument("https://example.com/news", {
    fetcher: async (input) => {
      if (String(input).endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /");
      }
      throw new Error("Direct page transport must not run.");
    },
    renderer: async (targetUrl) => {
      rendererCalls += 1;
      return {
        response: new Response(
          "<html><title>News</title><main>Public launch announcement</main></html>",
          { headers: { "content-type": "text/html" } },
        ),
        finalUrl: targetUrl,
        providerCredits: 5,
      };
    },
  });
  assert.equal(rendererCalls, 1);
  assert.equal(document.transport, "firecrawl");
  assert.match(document.normalizedContent, /launch announcement/);
});

test("primary rendered acquisition never runs when robots policy is unavailable", async () => {
  let callCount = 0;
  let rendererCalls = 0;
  await assert.rejects(
    acquirePublicDocument("https://example.com/app", {
      fetcher: async () => {
        callCount += 1;
        if (callCount === 1) throw new TypeError("robots unavailable");
        return new Response(
          '<html><title>App</title><div id="root"></div><script src="/app.js"></script></html>',
          { headers: { "content-type": "text/html" } },
        );
      },
      renderer: async (targetUrl) => {
        rendererCalls += 1;
        return {
          response: new Response("must not run"),
          finalUrl: targetUrl,
          providerCredits: 5,
        };
      },
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError &&
      error.code === "ROBOTS_UNAVAILABLE",
  );
  assert.equal(rendererCalls, 0);
});

test("primary rendered acquisition preserves an explicit target access block", async () => {
  let rendererCalls = 0;
  await assert.rejects(
    acquirePublicDocument("https://example.com/private", {
      fetcher: async () => new Response("User-agent: *\nAllow: /"),
      renderer: async (targetUrl) => {
        rendererCalls += 1;
        return {
          response: new Response("Forbidden", { status: 403 }),
          finalUrl: targetUrl,
          providerCredits: 5,
        };
      },
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError &&
      error.code === "AUTHENTICATION_REQUIRED",
  );
  assert.equal(rendererCalls, 1);
});

test("Firecrawl renderer preserves the target URL and reports provider credits", async () => {
  let requestedUrl = "";
  let scrapeOptions: Record<string, unknown> = {};
  const telemetryEvents: UsageEventPayload[] = [];
  const renderer = createFirecrawlRenderer({
    proxy: "auto",
    id: () => "render-event-1",
    now: () => new Date("2026-07-30T10:00:00.000Z"),
    telemetry: {
      async reportUsageEvent(payload) {
        telemetryEvents.push(payload);
        return { ok: true, eventId: "usage-1" };
      },
    },
    client: {
      async scrape(url, options) {
        requestedUrl = url;
        scrapeOptions = options;
        return {
          rawHtml: "<html><main>Rendered</main></html>",
          metadata: {
            sourceURL: url,
            url: "https://example.com/app",
            statusCode: 200,
            contentType: "text/html",
            scrapeId: "fc-scrape-1",
            creditsUsed: 5,
            proxyUsed: "basic",
          },
        };
      },
    },
  });
  const targetUrl = "https://example.com/app?view=pricing&region=se";
  const result = await renderer(targetUrl, {
    etag: '"version-1"',
    lastModified: "Wed, 29 Jul 2026 10:00:00 GMT",
  });
  assert.equal(requestedUrl, targetUrl);
  assert.deepEqual(scrapeOptions.formats, ["rawHtml", "markdown"]);
  assert.equal(scrapeOptions.maxAge, 0);
  assert.equal(scrapeOptions.proxy, "auto");
  assert.equal(result.providerCredits, 5);
  assert.equal(result.finalUrl, "https://example.com/app");
  assert.equal(telemetryEvents.length, 1);
  assert.equal(telemetryEvents[0].provider, "firecrawl");
  assert.equal(telemetryEvents[0].model, "firecrawl-scrape");
  assert.equal(telemetryEvents[0].request_id, "fc-scrape-1");
  assert.equal(telemetryEvents[0].usage.page_count, 1);
  assert.equal(telemetryEvents[0].usage.credit_count, 5);
  assert.equal(telemetryEvents[0].metadata.provider_credits, 5);
  assert.equal(telemetryEvents[0].metadata.proxy, "auto");
  assert.equal(telemetryEvents[0].metadata.conditional_request_requested, true);
});

test("Firecrawl renderer retries a provider-originated 500 once", async () => {
  let calls = 0;
  const telemetryEvents: UsageEventPayload[] = [];
  const renderer = createFirecrawlRenderer({
    id: () => `render-event-${calls}`,
    telemetry: {
      async reportUsageEvent(payload) {
        telemetryEvents.push(payload);
        return { ok: true, eventId: `usage-${telemetryEvents.length}` };
      },
    },
    client: {
      async scrape() {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error("temporary provider failure"), { status: 500 });
        return {
          rawHtml: "<html><main>Rendered</main></html>",
          metadata: { statusCode: 200, creditsUsed: 1 },
        };
      },
    },
  });

  const result = await renderer("https://example.com/app");
  assert.equal(calls, 2);
  assert.equal(result.response.status, 200);
  assert.deepEqual(
    telemetryEvents.map((event) => event.status),
    ["failed", "success"],
  );
  assert.deepEqual(
    telemetryEvents.map((event) => event.retry_count),
    [0, 1],
  );
});

test("Firecrawl renderer does not retry a target-site 500", async () => {
  let calls = 0;
  const renderer = createFirecrawlRenderer({
    client: {
      async scrape() {
        calls += 1;
        return {
          markdown: "target unavailable",
          metadata: { statusCode: 500, creditsUsed: 1 },
        };
      },
    },
  });

  const result = await renderer("https://example.com/app");
  assert.equal(calls, 1);
  assert.equal(result.response.status, 500);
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

test("source acquisition enforces robots, private redirects, and timeouts", async () => {
  await assert.rejects(
    acquirePublicDocument("https://example.com/private/report", {
      fetcher: async (input) =>
        String(input).endsWith("/robots.txt")
          ? new Response("User-agent: *\nDisallow: /private", { status: 200 })
          : new Response("not reached"),
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError && error.code === "ROBOTS_BLOCKED",
  );

  const redirectResponses = [
    new Response("", { status: 404 }),
    new Response(null, {
      status: 302,
      headers: { location: "http://127.0.0.1/admin" },
    }),
  ];
  await assert.rejects(
    acquirePublicDocument("https://example.com/start", {
      fetcher: async () => redirectResponses.shift()!,
    }),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      error.code === "PRIVATE_DESTINATION_BLOCKED",
  );

  let timeoutCalls = 0;
  await assert.rejects(
    acquirePublicDocument("https://example.com/slow", {
      fetcher: async () => {
        timeoutCalls += 1;
        if (timeoutCalls === 1) return new Response("", { status: 404 });
        throw new DOMException("Timed out", "TimeoutError");
      },
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError && error.code === "SOURCE_TIMEOUT",
  );
});

function withRobotsAllowed(fetcher: (input: RequestInfo | URL) => Promise<Response>) {
  return async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/robots.txt")) {
      return new Response("User-agent: *\nAllow: /", { status: 200 });
    }
    return fetcher(input);
  };
}

test("fetchClassifiedContent extracts normalized text from an HTML content link", async () => {
  const captured = await fetchClassifiedContent("https://example.com/whitepaper", {
    fetcher: withRobotsAllowed(async () =>
      new Response("<html><title>Whitepaper</title><main>Real evidence, not just a label</main></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      })),
  });
  assert.equal(captured.contentType, "text/html; charset=utf-8");
  assert.equal(captured.title, "Whitepaper");
  assert.match(captured.normalizedText, /Real evidence, not just a label/);
});

test("fetchClassifiedContent extracts text from a captured PDF via unpdf", async () => {
  const pdfBytes = await readFile(new URL("./fixtures/sample-content.pdf", import.meta.url));
  const captured = await fetchClassifiedContent("https://example.com/spec-sheet.pdf", {
    fetcher: withRobotsAllowed(async () =>
      new Response(pdfBytes, { status: 200, headers: { "content-type": "application/pdf" } })),
  });
  assert.equal(captured.contentType, "application/pdf");
  assert.match(captured.normalizedText, /Sequence3 capture fixture/);
  assert.equal(captured.bytes.byteLength, pdfBytes.byteLength);
});

test("fetchClassifiedContent rejects a content type outside the supported set", async () => {
  await assert.rejects(
    fetchClassifiedContent("https://example.com/archive.zip", {
      fetcher: withRobotsAllowed(async () =>
        new Response("binary", { status: 200, headers: { "content-type": "application/zip" } })),
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError && error.code === "UNSUPPORTED_CONTENT_TYPE",
  );
});

test("fetchClassifiedContent enforces its own byte limit, separate from CI_FETCH_LIMITS", async () => {
  const oversized = "x".repeat(EMAIL_LINK_CONTENT_LIMITS.maxBytes + 1);
  await assert.rejects(
    fetchClassifiedContent("https://example.com/huge", {
      fetcher: withRobotsAllowed(async () =>
        new Response(oversized, { status: 200, headers: { "content-type": "text/plain" } })),
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError && error.code === "SOURCE_TOO_LARGE",
  );
});

test("readBoundedBytes preserves the exact bytes readBoundedText decodes", async () => {
  const html = "<html><title>Byte check</title><main>Café evidence</main></html>";
  const bytes = await readBoundedBytes(
    new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
    EMAIL_LINK_CONTENT_LIMITS.maxBytes,
  );
  assert.equal(new TextDecoder().decode(bytes), html);
});

test("profile page discovery is deterministic, same-domain, social-aware, and bounded", () => {
  const html = `
    <a href="/contact">Contact</a>
    <a href="/products/b">B</a>
    <a href="/about">About</a>
    <a href="/products/a">A</a>
    <a href="/solutions">Solutions</a>
    <a href="/platform">Platform</a>
    <a href="/company">Company</a>
    <a href="https://other.example/about">External</a>
    <a href="http://127.0.0.1/about">Private</a>
    <a href="https://linkedin.com/company/acme">LinkedIn</a>
  `;
  const discovered = discoverCompanyProfileLinks(html, "https://example.com/");
  assert.equal(discovered.pageUrls.length, 5);
  assert.ok(discovered.pageUrls.every((url) => new URL(url).hostname === "example.com"));
  assert.deepEqual(discovered.socialUrls, ["https://linkedin.com/company/acme"]);
  assert.deepEqual(
    discovered,
    discoverCompanyProfileLinks(html, "https://example.com/"),
  );
});

test("Tangelo-style slash aliases converge to one canonical candidate", () => {
  const discovered = discoverCompanyProfileLinks(
    `
      <a href="/solutions">Solutions</a>
      <a href="/solutions/">Solutions trailing slash</a>
      <a href="/solutions/?utm_source=newsletter#overview">Tracked</a>
    `,
    "https://tangelo-software.com/",
  );
  const candidate = discovered.candidates.find(
    (item) => item.url === "https://tangelo-software.com/solutions",
  );
  assert.ok(candidate);
  assert.equal(
    discovered.candidates.filter((item) => item.url.includes("/solutions")).length,
    1,
  );
  assert.deepEqual(candidate.aliases, [
    "https://tangelo-software.com/solutions",
    "https://tangelo-software.com/solutions/",
    "https://tangelo-software.com/solutions/?utm_source=newsletter",
  ]);
});

test("profile collection keeps partial successes and never exceeds six documents", async () => {
  const links = Array.from(
    { length: 8 },
    (_, index) => `<a href="/products/${index}">Product ${index}</a>`,
  ).join("");
  const result = await collectCompanyProfileDocuments("https://example.com", {
    fetcher: async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /", { status: 200 });
      }
      if (url.endsWith("/products/2")) {
        return new Response("pdf", {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      if (url === "https://example.com/") {
        return new Response(`<html><title>Home</title><main>Acme</main>${links}</html>`, {
          headers: { "content-type": "text/html" },
        });
      }
      return new Response(`<html><title>Product</title><main>${url}</main></html>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });
  assert.ok(result.documents.length <= 6);
  assert.ok(result.documents.length >= 1);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].errorCode, "UNSUPPORTED_CONTENT_TYPE");
});

test("source redirects recheck robots rules for the destination path", async () => {
  await assert.rejects(
    () => acquirePublicDocument("https://example.com/start", {
      fetcher: async (input) => {
        const url = String(input);
        if (url.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nDisallow: /private");
        }
        if (url.endsWith("/start")) {
          return new Response(null, {
            status: 302,
            headers: { location: "/private/company" },
          });
        }
        throw new Error("Destination content must not be fetched.");
      },
    }),
    (error: unknown) =>
      error instanceof SourceAcquisitionError &&
      error.code === "ROBOTS_BLOCKED",
  );
});

test("search discovery preserves cited output and the complete source list", () => {
  const parsed = parseSearchDiscoveryResponse({
    output: [
      {
        type: "message",
        content: [{
          type: "output_text",
          text: "Acme sells a planning platform.",
          annotations: [{
            type: "url_citation",
            url: "https://example.com/about",
            title: "About Acme",
          }],
        }],
      },
      {
        type: "web_search_call",
        action: {
          sources: [{
            type: "url",
            url: "https://www.sec.gov/Archives/acme",
            title: "Acme filing",
          }],
        },
      },
    ],
  }, "gpt-test", ["Acme company overview"]);
  assert.equal(parsed.citations.length, 2);
  assert.match(parsed.reportText, /Acme sells a planning platform/);
  assert.match(parsed.reportText, /https:\/\/www\.sec\.gov/);
});

test("search discovery distinguishes an incomplete response from an empty result", () => {
  assert.throws(
    () => parseSearchDiscoveryResponse({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [{ type: "web_search_call", action: { sources: [] } }],
    }, "gpt-test", ["Acme company overview"]),
    (error: unknown) =>
      error instanceof SearchDiscoveryError &&
      error.code === "SEARCH_DISCOVERY_INCOMPLETE",
  );
});

test("blocked profile collection stores a secondary search-grounded report", async () => {
  const company = companyFixture();
  const scans: CiCompanyProfileScan[] = [];
  const inserted: Array<import("../lib/competitive-intelligence/repository").EvidenceInsert> = [];
  let createdBeforeProgress = false;
  const repository: CompanyProfileScanRepository = {
    async getCompany() { return company; },
    async getInitialCompanyProfileScan() { return null; },
    async createCompanyProfileScanRun(scan) { scans.push(scan); },
    async updateCompanyProfileScanRun(scanId, update) {
      Object.assign(scans.find((scan) => scan.id === scanId)!, update);
    },
    async addCompanyProfileScanEvidence() {},
    async latestEvidenceForCanonicalUrl() { return null; },
    async findEvidenceByHash() { return null; },
    async insertEvidence(input) { inserted.push(input); },
    async insertCompanyFieldSuggestions() {},
  };
  const router = {
    async execute(request: { taskId: string; moduleId: string }) {
      return {
        taskId: request.taskId,
        moduleId: request.moduleId,
        status: "completed",
        output: { suggestions: [] },
        selectedProviderId: "mock",
        selectedModelId: "mock-model",
        attempts: [],
        validation: { passed: true, checks: [] },
        routing: { policyVersion: "test", reasonCode: "MOCK", explanation: "Mock" },
        usage: { latencyMs: 1 },
        feedbackToken: "token",
      };
    },
  } as unknown as AiReasoningRouter;
  let sequence = 0;
  const result = await runCompanyProfileScan(company.id, "manual", {
    repository,
    router,
    now: () => new Date("2026-07-29T00:00:00.000Z"),
    id: () => `search-id-${++sequence}`,
    fetcher: async () => new Response("blocked", { status: 403 }),
    searchDiscoverer: async () => ({
      providerId: "openai",
      modelId: "gpt-test",
      queries: ["Acme company overview"],
      reportText:
        "Acme sells a planning platform.\n\nCited sources\n[1] About Acme — https://example.com/about",
      citations: [{ url: "https://example.com/about", title: "About Acme" }],
    }),
    onProgress: async (progress) => {
      if (progress.scanId) {
        createdBeforeProgress ||= scans.some((scan) => scan.id === progress.scanId);
        assert.ok(scans.some((scan) => scan.id === progress.scanId));
      }
    },
  });
  assert.equal(result.status, "completed");
  assert.equal(createdBeforeProgress, true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].canonicalUrl, null);
  assert.equal(inserted[0].metadata.acquisition, "search_grounded_discovery");
  assert.equal(inserted[0].metadata.direct_source_capture, false);
});

test("homepage HTTP errors fall back to targeted search discovery", async () => {
  const company = companyFixture();
  const scans: CiCompanyProfileScan[] = [];
  const associations: Array<{
    canonicalUrl: string;
    collectionStatus: string;
    errorCode: string | null;
  }> = [];
  let searchCalls = 0;
  const repository: CompanyProfileScanRepository = {
    async getCompany() { return company; },
    async getInitialCompanyProfileScan() { return null; },
    async createCompanyProfileScanRun(scan) { scans.push(scan); },
    async updateCompanyProfileScanRun(scanId, update) {
      Object.assign(scans.find((scan) => scan.id === scanId)!, update);
    },
    async addCompanyProfileScanEvidence(input) { associations.push(input); },
    async latestEvidenceForCanonicalUrl() { return null; },
    async findEvidenceByHash() { return null; },
    async insertEvidence() {},
    async insertCompanyFieldSuggestions() {},
  };
  const router = {
    async execute(request: { taskId: string; moduleId: string }) {
      return {
        taskId: request.taskId,
        moduleId: request.moduleId,
        status: "completed",
        output: { suggestions: [] },
        selectedProviderId: "mock",
        selectedModelId: "mock-model",
        attempts: [],
        validation: { passed: true, checks: [] },
        routing: { policyVersion: "test", reasonCode: "MOCK", explanation: "Mock" },
        usage: { latencyMs: 1 },
        feedbackToken: "token",
      };
    },
  } as unknown as AiReasoningRouter;
  let sequence = 0;
  const result = await runCompanyProfileScan(company.id, "manual", {
    repository,
    router,
    now: () => new Date("2026-07-30T00:00:00.000Z"),
    id: () => `http-fallback-id-${++sequence}`,
    fetcher: async () => new Response("upstream failure", { status: 500 }),
    researchTopics: ["product line and flagship products"],
    searchDiscoverer: async (input) => {
      searchCalls += 1;
      assert.deepEqual(input.topics, ["product line and flagship products"]);
      return {
        providerId: "openai",
        modelId: "gpt-test",
        queries: ["Acme product line and flagship products"],
        reportText:
          "Acme sells a planning platform.\n\nCited sources\n[1] About Acme — https://example.com/about",
        citations: [{ url: "https://example.com/about", title: "About Acme" }],
      };
    },
  });

  assert.equal(result.status, "completed");
  assert.equal(searchCalls, 1);
  assert.equal(scans[0].safeErrorCode, null);
  assert.ok(associations.some((item) =>
    item.canonicalUrl === company.websiteUrl &&
    item.collectionStatus === "failed" &&
    item.errorCode === "SOURCE_HTTP_ERROR"
  ));
  assert.ok(associations.some((item) =>
    item.collectionStatus === "captured" && item.errorCode === null
  ));
});

test("profile scan AI input enforces per-document and total character limits", () => {
  const documents = Array.from({ length: 10 }, (_, index) => ({
    id: `evidence-${index}`,
    canonicalUrl: `https://example.com/${index}`,
    title: `Page ${index}`,
    normalizedContent: "x".repeat(50_000),
  }));
  const bounded = buildCompanyProfileScanInput(documents);
  assert.ok(bounded.length <= 6);
  assert.ok(bounded.every((item) => item.normalizedContent.length <= 40_000));
  assert.ok(
    bounded.reduce((sum, item) => sum + item.normalizedContent.length, 0) <=
      120_000,
  );
});

test("profile field extraction reserves a distinct fallback and persists attempt diagnostics", async () => {
  const company = companyFixture();
  const scans: CiCompanyProfileScan[] = [{
    id: "scan-retry-budget",
    companyId: company.id,
    trigger: "manual",
    status: "analyzing",
    companyUpdatedAt: company.updatedAt,
    taskId: null,
    feedbackToken: null,
    providerId: null,
    modelId: null,
    policyVersion: null,
    instructionVersion: "1",
    schemaVersion: "1",
    scanVersion: "1",
    safeErrorCode: null,
    unresolvedReason: null,
    reviewOutcome: null,
    startedAt: company.updatedAt,
    completedAt: null,
    evidence: [],
    suggestions: [],
  }];
  const repository = {
    async updateCompanyProfileScanRun(scanId: string, update: Record<string, unknown>) {
      Object.assign(scans.find((scan) => scan.id === scanId)!, update);
    },
    async insertCompanyFieldSuggestions() {},
  } as unknown as CompanyProfileScanRepository;
  let captured: Record<string, unknown> | undefined;
  const router = {
    async execute(request: Record<string, unknown>) {
      captured = request;
      return {
        taskId: String(request.taskId),
        moduleId: String(request.moduleId),
        status: "unresolved",
        selectedProviderId: "anthropic",
        selectedModelId: "claude-sonnet-4-5",
        attempts: [
          { providerId: "openai", modelId: "gpt-5-mini" },
          { providerId: "anthropic", modelId: "claude-sonnet-4-5" },
        ],
        validation: { passed: false, checks: [] },
        routing: {
          policyVersion: "test-policy",
          reasonCode: "TEST",
          explanation: "Test",
        },
        usage: { latencyMs: 30_010 },
        failureCode: "PROVIDER_TIMEOUT",
        unresolvedReason: "Both bounded attempts timed out.",
        feedbackToken: "feedback",
      };
    },
  } as unknown as AiReasoningRouter;
  await analyzeCompanyProfileEvidence({
    company,
    scanId: "scan-retry-budget",
    evidenceDocuments: [{
      id: "evidence-1",
      canonicalUrl: "https://example.com/about",
      title: "About",
      normalizedContent: "Acme Holdings AB builds the Acme Platform.",
    }],
    repository,
    router,
    now: () => new Date("2026-07-29T00:00:00.000Z"),
    id: () => "task-1",
  });
  assert.equal(captured?.qualityTier, "high");
  assert.equal(captured?.expectedOutputTokens, 2_400);
  assert.equal(captured?.maxLatencyMs, 180_000);
  const capturedEvidence = (
    captured?.input as {
      evidence?: Array<{ spans?: Array<{ evidenceSpanId: string; text: string }> }>;
    }
  )?.evidence;
  assert.equal(capturedEvidence?.[0]?.spans?.[0]?.text, "Acme Holdings AB builds the Acme Platform.");
  assert.match(
    capturedEvidence?.[0]?.spans?.[0]?.evidenceSpanId ?? "",
    /^evidence-1:span-001$/,
  );
  assert.deepEqual(captured?.retryPolicyOverride, {
    maxTotalAttempts: 3,
    maxAttemptsPerModel: 2,
    maxDistinctModels: 2,
    allowSameModelRetry: false,
    allowFallbackModel: true,
    allowQualityEscalation: false,
    allowRepairAttempt: true,
    preferFallbackOnTimeout: true,
    maxCumulativeLatencyMs: 180_000,
    maxAttemptLatencyMs: 60_000,
    minFallbackReserveMs: 60_000,
  });
  assert.equal(scans[0].providerId, "anthropic");
  assert.equal(scans[0].modelId, "claude-sonnet-4-5");
});

test("profile provider schema stays constant as evidence volume grows", () => {
  const small = buildCompanyProfileScanOutputSchema([{
    id: "one",
    canonicalUrl: "https://example.com/one",
    title: "One",
    normalizedContent: "One fact.",
  }]);
  const large = buildCompanyProfileScanOutputSchema(Array.from({ length: 6 }, (_, index) => ({
    id: `evidence-${index}`,
    canonicalUrl: `https://example.com/${index}`,
    sourceUrls: Array.from({ length: 20 }, (__, source) =>
      `https://example.com/${index}/${source}`),
    title: `Evidence ${index}`,
    normalizedContent: Array.from({ length: 120 }, (__, line) =>
      `Evidence line ${index}-${line} with a bounded provider reference.`).join("\n"),
  })));
  assert.equal(JSON.stringify(large), JSON.stringify(small));
  assert.ok(JSON.stringify(large).length < 10_000);
});

test("profile and knowledge extraction run as separate bounded provider tasks", async () => {
  const requests: Record<string, unknown>[] = [];
  let finalStatus = "analyzing";
  const repository = {
    async updateCompanyProfileScanRun(_scanId: string, update: Record<string, unknown>) {
      if (typeof update.status === "string") finalStatus = update.status;
    },
    async insertCompanyFieldSuggestions() {},
    async insertCompanyKnowledgeCandidates() {},
  } as unknown as CompanyProfileScanRepository;
  const router = {
    async execute(request: Record<string, unknown>) {
      requests.push(request);
      const knowledge = String(request.taskId).endsWith("-knowledge");
      return {
        taskId: String(request.taskId),
        moduleId: String(request.moduleId),
        status: "completed",
        output: knowledge ? { knowledgeCandidates: [] } : { suggestions: [] },
        attempts: [],
        validation: { passed: true, checks: [] },
        routing: { policyVersion: "test", reasonCode: "TEST", explanation: "Test" },
        usage: { latencyMs: 1 },
      };
    },
  } as unknown as AiReasoningRouter;
  const result = await analyzeCompanyProfileEvidence({
    company: companyFixture(),
    scanId: "scan-split",
    evidenceDocuments: [{
      id: "evidence-1",
      canonicalUrl: "https://example.com/about",
      title: "About",
      normalizedContent: "Acme builds the Acme Platform.",
    }],
    repository,
    router,
    id: () => "task-split",
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests.map((request) =>
      (request.workflowContext as { stepName: string }).stepName),
    ["company-profile-fields", "company-knowledge-facts"],
  );
  assert.deepEqual(
    requests.map((request) => request.expectedOutputTokens),
    [2_400, 4_800],
  );
  assert.equal(finalStatus, "completed");
  assert.equal(result.status, "completed");
});

function companyFixture(): CiCompany {
  return {
    id: "company-1",
    name: "Acme",
    slug: "acme",
    legalEntities: ["Acme AB"],
    aliases: [],
    ownedDomains: [],
    websiteUrl: "https://example.com/",
    productUrls: ["https://example.com/product"],
    socialUrls: [],
    notes: "Manual context",
    status: "active",
    category: "competitor",
    websiteValidatedAt: "2026-07-28T00:00:00.000Z",
    logoUrl: null,
    logoSource: null,
    logoUpdatedAt: null,
    recognitionState: "confirmed",
    scanState: "active",
    organisationType: "Company",
    relationships: [],
    updateSources: [],
    dataSources: [],
    isSelf: false,
    validatedFields: [],
    createdAt: "2026-07-28T00:00:00.000Z",
    updatedAt: "2026-07-28T00:00:00.000Z",
  };
}

test("brief Phase 0 rejects sparse or stale inputs without a completed-looking report", () => {
  const readiness = assessBriefReadiness(
    [{
      normalizedHash: "one-hash",
      publishedAt: null,
      retrievedAt: "2025-01-01T00:00:00.000Z",
    }],
    [],
    new Date("2026-08-31T12:00:00.000Z"),
  );
  assert.equal(readiness.status, "insufficient");
  assert.equal(readiness.missing.length, 3);
  const content = buildInsufficientBrief({
    companyName: "Lucanet",
    generatedAt: "2026-08-31T12:00:00.000Z",
    evidenceIds: ["evidence-1"],
    readiness,
  });
  assert.match(content, /competitive brief — not ready/);
  assert.match(content, /insufficient evidence/i);
  assert.match(content, /did not run or spend on an AI model/i);
  assert.doesNotMatch(content, /## What changed/);
  assert.doesNotMatch(content, /## Risks and opportunities/);
});

test("industry-governance briefs additionally require at least one official-source evidence record", () => {
  const now = new Date("2026-08-31T12:00:00.000Z");
  const evidence = [
    { normalizedHash: "hash-1", publishedAt: null, retrievedAt: "2026-08-01T00:00:00.000Z", isOfficialSource: false },
    { normalizedHash: "hash-2", publishedAt: null, retrievedAt: "2026-08-15T00:00:00.000Z", isOfficialSource: false },
  ];
  const insights = [{ id: "insight-1" }];

  const withoutCategory = assessBriefReadiness(evidence, insights, now);
  assert.equal(withoutCategory.status, "ready");

  const asCompetitor = assessBriefReadiness(evidence, insights, now, "competitor");
  assert.equal(asCompetitor.status, "ready");

  const asGovernanceUnofficial = assessBriefReadiness(evidence, insights, now, "industry_governance");
  assert.equal(asGovernanceUnofficial.status, "insufficient");
  assert.match(asGovernanceUnofficial.missing.join(" "), /official source/i);
  assert.equal(asGovernanceUnofficial.officialEvidenceCount, 0);

  const asGovernanceOfficial = assessBriefReadiness(
    [...evidence, { normalizedHash: "hash-3", publishedAt: null, retrievedAt: "2026-08-20T00:00:00.000Z", isOfficialSource: true }],
    insights,
    now,
    "industry_governance",
  );
  assert.equal(asGovernanceOfficial.status, "ready");
  assert.equal(asGovernanceOfficial.officialEvidenceCount, 1);
});

test("stakeholder briefing helpers strip provenance, detect readiness, and read headline bullets from the frozen brief text", () => {
  const readyMarkdown = [
    "# Lucanet competitive brief",
    "",
    "Generated 2026-08-31T12:00:00.000Z. Evidence and analysis remain versioned in PMM OS.",
    "",
    "## Company snapshot",
    "",
    "Lucanet is monitored through 3 captured evidence versions.",
    "",
    "## What changed",
    "",
    "- **New pricing tier announced** — Lucanet added an enterprise tier with usage-based billing.",
    "- **Partnership with Acme** — Lucanet integrated with Acme's platform.",
    "",
    "## Why it matters",
    "",
    "- Pricing pressure on our enterprise segment.",
    "",
    "## Risks and opportunities",
    "",
    "- Risk: enterprise deals may stall pending a competing offer.",
    "",
    "## Recommended follow-up",
    "",
    "- Brief sales on the new tier before the next enterprise renewal.",
    "",
    "## Sources",
    "",
    "- [Pricing page](https://example.com/pricing) — evidence `ev-1`, retrieved 2026-08-30",
    "",
    "## Provenance",
    "",
    "- Active insights used: insight-1, insight-2",
    "- Evidence versions used: ev-1, ev-2, ev-3",
    "- Brief composition: deterministic PMM OS template v1.0.0",
  ].join("\n");

  assert.equal(isBriefNotReady({ evidenceCount: 0 }), true, "a normal title cannot establish readiness for a legacy source-free output");
  assert.equal(isBriefNotReady({ evidenceCount: 2, readiness: { status: "ready", distinctEvidenceCount: 2, recentEvidenceCount: 1, officialEvidenceCount: 0, insightCount: 1, missing: [] } }), false);

  const stripped = stripBriefSections(readyMarkdown, ["Provenance"]);
  assert.doesNotMatch(stripped, /## Provenance/);
  assert.doesNotMatch(stripped, /Active insights used/);
  assert.match(stripped, /## Sources/);
  assert.match(stripped, /## Recommended follow-up/);

  const headlines = parseWhatChangedHeadlines(readyMarkdown);
  assert.deepEqual(headlines, [
    { title: "New pricing tier announced", summary: "Lucanet added an enterprise tier with usage-based billing." },
    { title: "Partnership with Acme", summary: "Lucanet integrated with Acme's platform." },
  ]);
});

test("company identity guardrails accept verified company and matched social URLs only", () => {
  const profile = companyProfile({
    ...companyFixture(),
    socialUrls: ["https://www.linkedin.com/company/acme"],
  });
  assert.equal(
    isCompanyIdentityAnchoredSource(profile, "https://news.example.com/releases/1"),
    true,
  );
  assert.equal(
    isCompanyIdentityAnchoredSource(
      profile,
      "https://www.linkedin.com/company/acme/posts/launch",
    ),
    true,
  );
  assert.equal(
    isCompanyIdentityAnchoredSource(profile, "https://industry-news.example/story"),
    false,
  );
  assert.equal(
    isCompanyIdentityAnchoredSource(
      profile,
      "https://www.linkedin.com/in/alex-example",
    ),
    true,
  );
  assert.equal(
    isCompanyIdentityAnchoredSource(
      profile,
      "https://people.example/alex",
      ["https://people.example/alex"],
    ),
    true,
  );
});

test("structured profile output rejects unknown evidence, invented excerpts, and source mismatches", () => {
  const company = companyFixture();
  const evidence = [{
    id: "evidence-1",
    canonicalUrl: "https://example.com/about",
    title: "About Acme",
    normalizedContent: "Acme Holdings AB builds the Acme Platform.",
  }];
  const base = {
    suggestions: [{
      fieldName: "legalEntities",
      suggestedValue: ["Acme Holdings AB"],
      operation: "add",
      confidence: 91,
      rationale: "The legal entity is named on the company page.",
      evidenceReferences: [{
        evidenceId: "evidence-1",
        excerpt: "Acme Holdings AB",
        claim: "The page identifies Acme Holdings AB.",
        sourceUrl: "HTTPS://EXAMPLE.COM:443/about#identity",
      }],
    }],
  };
  const valid = validateCompanyProfileScanOutput(
    base,
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "suggestion-1",
    "2026-07-29T00:00:00.000Z",
  );
  assert.equal(valid?.[0].evidenceReferences[0].sourceUrl, "https://example.com/about");
  const secondary = validateCompanyProfileScanOutput(
    base,
    companyProfile(company),
    [{
      ...evidence[0],
      canonicalUrl: "https://search.example/report",
      sourceUrls: ["https://example.com/about"],
      evidenceTier: "secondary",
    }],
    "scan-1",
    company.id,
    () => "suggestion-secondary",
    "2026-07-29T00:00:00.000Z",
  );
  assert.equal(secondary?.[0].confidence, 70);
  assert.equal(
    validateCompanyProfileScanOutput(
      {
        suggestions: [{
          ...base.suggestions[0],
          evidenceReferences: [{
            ...base.suggestions[0].evidenceReferences[0],
            evidenceId: "unknown",
          }],
        }],
      },
      companyProfile(company),
      evidence,
      "scan-1",
      company.id,
      () => "suggestion-1",
      "2026-07-29T00:00:00.000Z",
    ),
    null,
  );
  assert.equal(
    validateCompanyProfileScanOutput(
      {
        suggestions: [{
          ...base.suggestions[0],
          evidenceReferences: [{
            ...base.suggestions[0].evidenceReferences[0],
            excerpt: "invented legal entity",
          }],
        }],
      },
      companyProfile(company),
      evidence,
      "scan-1",
      company.id,
      () => "suggestion-1",
      "2026-07-29T00:00:00.000Z",
    ),
    null,
  );
  const detailedFailure = validateCompanyProfileScanOutputDetailed(
    {
      suggestions: [{
        ...base.suggestions[0],
        evidenceReferences: [{
          ...base.suggestions[0].evidenceReferences[0],
          excerpt: "invented legal entity",
        }],
      }],
    },
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "suggestion-1",
    "2026-07-29T00:00:00.000Z",
  );
  assert.equal(detailedFailure.passed, false);
  if (!detailedFailure.passed) {
    assert.equal(detailedFailure.code, "EXCERPT_NOT_FOUND");
    assert.equal(
      detailedFailure.path,
      "$.suggestions[0].evidenceReferences[0].excerpt",
    );
  }
});

test("profile output hydrates preserved verbatim excerpts from stable evidence span IDs", () => {
  const company = companyFixture();
  const evidence = [{
    id: "evidence-1",
    canonicalUrl: "https://example.com/about",
    title: "About Acme",
    normalizedContent:
      "About Acme\nAcme Holdings AB builds the Acme Platform.\nTrusted by teams.",
  }];
  const spans = buildCompanyProfileEvidenceSpans(evidence);
  const identitySpan = spans.find(
    (span) => span.text === "Acme Holdings AB builds the Acme Platform.",
  );
  assert.ok(identitySpan);
  const output = {
    suggestions: [{
      fieldName: "legalEntities",
      suggestedValue: ["Acme Holdings AB"],
      operation: "add",
      confidence: 91,
      rationale: "The company page states the legal entity.",
      evidenceReferences: [{
        evidenceId: evidence[0].id,
        evidenceSpanId: identitySpan.evidenceSpanId,
        claim: "The page identifies Acme Holdings AB.",
        sourceUrl: evidence[0].canonicalUrl,
      }],
    }],
  };
  const valid = validateCompanyProfileScanOutput(
    output,
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "suggestion-1",
    "2026-07-29T00:00:00.000Z",
  );
  assert.equal(
    valid?.[0].evidenceReferences[0].excerpt,
    "Acme Holdings AB builds the Acme Platform.",
  );
  const invalid = validateCompanyProfileScanOutputDetailed(
    {
      suggestions: [{
        ...output.suggestions[0],
        evidenceReferences: [{
          ...output.suggestions[0].evidenceReferences[0],
          evidenceSpanId: "evidence-1:span-999",
        }],
      }],
    },
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "suggestion-1",
    "2026-07-29T00:00:00.000Z",
  );
  assert.equal(invalid.passed, false);
  if (!invalid.passed) {
    assert.equal(invalid.code, "UNKNOWN_EVIDENCE_SPAN");
  }
});

test("company enrichment validates discrete knowledge facts against stored evidence", () => {
  const company = companyFixture();
  const evidence = [{
    id: "evidence-pricing",
    canonicalUrl: "https://example.com/pricing",
    title: "Pricing",
    normalizedContent: "Acme Pro starts at $49 per workspace each month.",
  }];
  const span = buildCompanyProfileEvidenceSpans(evidence)[0];
  const result = validateCompanyProfileScanOutputDetailed(
    {
      suggestions: [],
      knowledgeCandidates: [{
        topic: "pricing",
        statement: "Acme Pro starts at $49 per workspace each month.",
        confidence: 94,
        rationale: "The official pricing page states the current entry price.",
        evidenceReferences: [{
          evidenceId: evidence[0].id,
          evidenceSpanId: span.evidenceSpanId,
          claim: "Acme publishes a $49 monthly starting price for Pro.",
          sourceUrl: evidence[0].canonicalUrl,
        }],
      }],
    },
    companyProfile(company),
    evidence,
    "scan-pricing",
    company.id,
    () => "knowledge-1",
    "2026-07-30T00:00:00.000Z",
  );
  assert.equal(result.passed, true);
  if (result.passed) {
    assert.equal(result.knowledgeCandidates.length, 1);
    assert.equal(result.knowledgeCandidates[0].topic, "pricing");
    assert.equal(
      result.knowledgeCandidates[0].evidenceReferences[0].excerpt,
      evidence[0].normalizedContent,
    );
  }
});

test("knowledge review bulk decisions preserve edits and source provenance", () => {
  const candidate: CiCompanyKnowledgeCandidate = {
    id: "knowledge-candidate-1",
    scanId: "scan-1",
    companyId: "company-1",
    topic: "partnership",
    statement: "Acme partners with Northstar Cloud.",
    confidence: 88,
    rationale: "Supported by the announcement.",
    evidenceReferences: [{
      evidenceId: "evidence-1",
      excerpt: "Acme and Northstar Cloud announced a strategic partnership.",
      claim: "The companies announced a partnership.",
      sourceUrl: "https://example.com/news/partnership",
    }],
    status: "pending",
    rejectionReason: null,
    reviewedAt: null,
    appliedAt: null,
    createdAt: "2026-07-30T00:00:00.000Z",
  };
  const result = resolveCompanyKnowledgeReview([candidate], [{
    candidateId: candidate.id,
    decision: "edit",
    editedValue: "Acme has a strategic partnership with Northstar Cloud.",
  }]);
  assert.equal(result.accepted, 1);
  assert.equal(result.edited, true);
  assert.equal(result.decisions[0].status, "edited");
  assert.equal(result.decisions[0].candidate.evidenceReferences[0].evidenceId, "evidence-1");
});

test("profile merge preserves manual scalar values and deduplicates array additions", () => {
  const profile = companyProfile(companyFixture());
  const filled = mergeCompanyProfileSuggestion(
    profile,
    "notes",
    "fill",
    "AI context",
  );
  assert.equal(filled.notes, "Manual context");
  const merged = mergeCompanyProfileSuggestion(
    profile,
    "legalEntities",
    "add",
    ["Acme AB", "Acme Holdings AB"],
  );
  assert.deepEqual(merged.legalEntities, ["Acme AB", "Acme Holdings AB"]);
  assert.equal(profile.legalEntities.length, 1);
});

test("reviewer mergeMode overrides the AI-decided operation for add vs overwrite", () => {
  const profile = companyProfile(companyFixture());
  const appended = mergeCompanyProfileSuggestion(
    profile,
    "notes",
    "replace",
    "New research finding",
    "add",
  );
  assert.equal(appended.notes, "Manual context\n\nNew research finding");
  const overwritten = mergeCompanyProfileSuggestion(
    profile,
    "legalEntities",
    "add",
    ["Acme Holdings AB"],
    "overwrite",
  );
  assert.deepEqual(overwritten.legalEntities, ["Acme Holdings AB"]);
  assert.throws(
    () => mergeCompanyProfileSuggestion(profile, "websiteUrl", "replace", "https://new.example.com/", "add"),
    (error: unknown) => error instanceof Error && "code" in error && error.code === "INVALID_MERGE_MODE",
  );
});

test("a validated field only accepts an overwrite suggestion marked as a correction", () => {
  const company = companyFixture();
  const evidence = [{
    id: "evidence-1",
    canonicalUrl: "https://example.com/about",
    title: "About",
    normalizedContent: "Acme Holdings AB is now named Acme Group AB.",
  }];
  const buildOutput = (isCorrection: boolean) => ({
    suggestions: [{
      fieldName: "name",
      operation: "replace",
      suggestedValue: "Acme Group AB",
      confidence: 90,
      rationale: "Renamed per the about page.",
      isCorrection,
      evidenceReferences: [{
        evidenceId: "evidence-1",
        evidenceSpanId: "evidence-1:span-001",
        claim: "The company renamed itself.",
        sourceUrl: "https://example.com/about",
      }],
    }],
  });
  const dropped = validateCompanyProfileScanOutputDetailed(
    buildOutput(false),
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "id",
    "2026-08-01T00:00:00.000Z",
    { validatedFields: ["name"] },
  );
  assert.equal(dropped.passed, true);
  if (dropped.passed) assert.equal(dropped.suggestions.length, 0);
  const kept = validateCompanyProfileScanOutputDetailed(
    buildOutput(true),
    companyProfile(company),
    evidence,
    "scan-1",
    company.id,
    () => "id",
    "2026-08-01T00:00:00.000Z",
    { validatedFields: ["name"] },
  );
  assert.equal(kept.passed, true);
  if (kept.passed) assert.equal(kept.suggestions.length, 1);
});

test("profile scans reuse same-company evidence without cross-company duplicate links", async () => {
  const company = companyFixture();
  let activeCompany = company;
  const scans: CiCompanyProfileScan[] = [];
  const associations: Array<Record<string, unknown>> = [];
  const inserted: Array<import("../lib/competitive-intelligence/repository").EvidenceInsert> = [];
  const latest = new Map<string, {
    id: string;
    versionNumber: number;
    normalizedHash: string;
  }>();
  let homepageBody =
    "<html><title>Acme</title><nav><a href=\"/about\">About</a></nav><main>Acme profile</main></html>";
  const repository: CompanyProfileScanRepository = {
    async getCompany() { return activeCompany; },
    async getInitialCompanyProfileScan() { return null; },
    async createCompanyProfileScanRun(scan) { scans.push(scan); },
    async updateCompanyProfileScanRun(scanId, update) {
      Object.assign(scans.find((scan) => scan.id === scanId)!, update);
    },
    async addCompanyProfileScanEvidence(input) { associations.push(input); },
    async latestEvidenceForCanonicalUrl(companyId, url) {
      return latest.get(`${companyId}|${url}`) ?? null;
    },
    async findEvidenceByHash(companyId, hash) {
      return inserted.find(
        (item) => item.companyId === companyId && item.normalizedHash === hash,
      )?.id ?? null;
    },
    async insertEvidence(input) {
      inserted.push(input);
      latest.set(`${input.companyId}|${input.canonicalUrl!}`, {
        id: input.id,
        versionNumber: input.versionNumber,
        normalizedHash: input.normalizedHash,
      });
    },
    async insertCompanyFieldSuggestions() {},
  };
  const router = {
    async execute(request: { taskId: string; moduleId: string }) {
      return {
        taskId: request.taskId,
        moduleId: request.moduleId,
        status: "completed",
        output: { suggestions: [] },
        selectedProviderId: "mock",
        selectedModelId: "mock-model",
        attempts: [],
        validation: { passed: true, checks: [] },
        routing: { policyVersion: "test", reasonCode: "MOCK", explanation: "Mock" },
        usage: { latencyMs: 1 },
        feedbackToken: "token",
      };
    },
    async submitFeedback() {},
    async explainRouting() { return null; },
  } as unknown as AiReasoningRouter;
  let sequence = 0;
  const dependencies = {
    repository,
    router,
    now: () => new Date("2026-07-29T00:00:00.000Z"),
    id: () => `id-${++sequence}`,
    fetcher: async (input: RequestInfo | URL) =>
      String(input).endsWith("/robots.txt")
        ? new Response("User-agent: *\nAllow: /")
        : new Response(
            String(input).endsWith("/about")
              ? "<html><title>Acme</title><main>Acme profile</main></html>"
              : homepageBody,
            {
            headers: { "content-type": "text/html" },
            },
          ),
  };
  await runCompanyProfileScan(company.id, "manual", dependencies);
  await runCompanyProfileScan(company.id, "manual", dependencies);
  assert.equal(inserted.length, 3);
  assert.equal(inserted[1].duplicateOfId, inserted[0].id);
  assert.equal(associations.at(-1)?.collectionStatus, "reused");
  homepageBody =
    "<html><title>Acme</title><nav><a href=\"/about\">About</a></nav><main>Changed Acme profile</main></html>";
  await runCompanyProfileScan(company.id, "manual", dependencies);
  assert.equal(inserted.length, 5);
  const homepageVersion = inserted.find(
    (item) => item.canonicalUrl === "https://example.com/" && item.versionNumber === 2,
  );
  assert.equal(homepageVersion?.previousEvidenceId, inserted[0].id);
  activeCompany = {
    ...company,
    id: "company-2",
    name: "Bravo",
    slug: "bravo",
  };
  await runCompanyProfileScan(activeCompany.id, "manual", dependencies);
  const secondCompanyEvidence = inserted.filter(
    (item) => item.companyId === activeCompany.id,
  );
  assert.ok(secondCompanyEvidence.length >= 2);
  const companyByEvidenceId = new Map(
    inserted.map((item) => [item.id, item.companyId]),
  );
  assert.ok(secondCompanyEvidence.every(
    (item) =>
      item.duplicateOfId === null ||
      companyByEvidenceId.get(item.duplicateOfId) === activeCompany.id,
  ));
});

test("initial profile scans are idempotent and do not start duplicate collection", async () => {
  const company = companyFixture();
  const existing: CiCompanyProfileScan = {
    id: "scan-existing",
    companyId: company.id,
    trigger: "initial",
    status: "unresolved",
    companyUpdatedAt: company.updatedAt,
    taskId: null,
    feedbackToken: null,
    providerId: null,
    modelId: null,
    policyVersion: null,
    instructionVersion: "1",
    schemaVersion: "1",
    scanVersion: "1",
    safeErrorCode: "NO_ELIGIBLE_MODEL",
    unresolvedReason: "No model configured.",
    reviewOutcome: null,
    startedAt: company.updatedAt,
    completedAt: company.updatedAt,
    evidence: [],
    suggestions: [],
  };
  let created = false;
  const repository = {
    async getCompany() { return company; },
    async getInitialCompanyProfileScan() { return existing; },
    async createCompanyProfileScanRun() { created = true; },
  } as unknown as CompanyProfileScanRepository;
  const result = await runCompanyProfileScan(company.id, "initial", {
    repository,
    fetcher: async () => {
      throw new Error("Fetch must not run for an idempotent initial scan.");
    },
  });
  assert.equal(result.idempotent, true);
  assert.equal(created, false);
});

test("manual profile edits require optimistic concurrency and record normalized values", async () => {
  const company = companyFixture();
  assert.throws(
    () => prepareCompanyProfileUpdate(company, {
      name: "Acme",
      expectedUpdatedAt: "2026-07-27T00:00:00.000Z",
    }, new Date("2026-07-28T00:00:00.000Z")),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      error.code === "COMPANY_UPDATE_CONFLICT",
  );
  const savedUpdate = prepareCompanyProfileUpdate(company, {
    name: "Acme Group",
    websiteUrl: "HTTPS://EXAMPLE.COM:443",
    legalEntities: "Acme AB\nAcme AB\nAcme Group AB",
    productUrls: company.productUrls,
    socialUrls: [],
    notes: "Updated manually",
    expectedUpdatedAt: company.updatedAt,
  }, new Date("2026-07-28T00:00:00.000Z"));
  assert.equal(savedUpdate.after.websiteUrl, "https://example.com/");
  assert.deepEqual(
    savedUpdate.after.legalEntities,
    ["Acme AB", "Acme Group AB"],
  );
  assert.equal(
    savedUpdate.updatedAt,
    nextUpdatedAt(new Date(company.updatedAt), company.updatedAt),
  );
});

test("scan review applies accepted and edited values, rejects others, and preserves decisions", () => {
  const company = companyFixture();
  const suggestions: CiCompanyFieldSuggestion[] = [
    {
      id: "suggestion-legal",
      scanId: "scan-1",
      proposalRunId: null,
      companyId: company.id,
      fieldName: "legalEntities",
      operation: "add",
      suggestedValue: ["Acme AB", "Acme Holdings AB"],
      confidence: 95,
      rationale: "Supported",
      evidenceReferences: [],
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt: company.updatedAt,
    },
    {
      id: "suggestion-notes",
      scanId: "scan-1",
      proposalRunId: null,
      companyId: company.id,
      fieldName: "notes",
      operation: "replace",
      suggestedValue: "AI Context",
      confidence: 80,
      rationale: "Supported",
      evidenceReferences: [],
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt: company.updatedAt,
    },
    {
      id: "suggestion-website",
      scanId: "scan-1",
      proposalRunId: null,
      companyId: company.id,
      fieldName: "websiteUrl",
      operation: "replace",
      suggestedValue: "https://new.example.com/",
      confidence: 70,
      rationale: "Supported",
      evidenceReferences: [],
      status: "pending",
      rejectionReason: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt: company.updatedAt,
    },
  ];
  const result = resolveCompanyProfileReview(
    companyProfile(company),
    suggestions,
    [
      { suggestionId: "suggestion-legal", decision: "accept" },
      {
        suggestionId: "suggestion-notes",
        decision: "edit",
        editedValue: "User-edited scan Context",
      },
      { suggestionId: "suggestion-website", decision: "reject", reasonCode: "irrelevant" },
    ],
  );
  assert.equal(result.reviewOutcome, "accepted_with_edits");
  assert.deepEqual(
    result.after.legalEntities,
    ["Acme AB", "Acme Holdings AB"],
  );
  assert.equal(result.after.notes, "User-edited scan Context");
  assert.equal(result.after.websiteUrl, company.websiteUrl);
  assert.deepEqual(
    result.decisions.map((item) => item.status),
    ["applied", "edited", "rejected"],
  );
  assert.equal(result.decisions[2].rejectionReason, "irrelevant");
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
  assert.equal(ranked.policyVersion, "1.1.0");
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

function evidenceFixture(overrides: Partial<CiEvidenceDetail> = {}): CiEvidenceDetail {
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
    isOfficialSource: false,
    author: null,
    language: "en",
    originalContent: "Acme launched a new enterprise pricing tier for security teams.",
    normalizedContent: "Acme launched a new enterprise pricing tier for security teams.",
    metadata: {},
    sourceLabel: null,
    aliases: [],
    archiveProvenance: null,
    checks: [],
    stages: [],
    ...overrides,
  };
}

test("evidence analysis reserves enough output and latency for structured results", () => {
  const evidence = evidenceFixture();
  const options = buildEvidenceAnalysisTaskOptions(evidence);

  assert.equal(options.qualityTier, "high");
  assert.equal(options.expectedOutputTokens, 3_200);
  assert.equal(options.maxLatencyMs, 240_000);
  assert.deepEqual(options.retryPolicyOverride, {
    maxTotalAttempts: 3,
    maxAttemptsPerModel: 2,
    maxDistinctModels: 2,
    allowSameModelRetry: false,
    allowFallbackModel: true,
    allowQualityEscalation: false,
    allowRepairAttempt: true,
    preferFallbackOnTimeout: true,
    maxCumulativeLatencyMs: 240_000,
    maxAttemptLatencyMs: 120_000,
    minFallbackReserveMs: 120_000,
  });
  assert.equal(options.validation.customValidator({}).passed, false);
});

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

test("AI output validation parses compliance fields for industry-governance evidence and defaults them to null otherwise", () => {
  const baseInsight = {
    title: "New reporting deadline announced",
    summary: "The regulator set a new quarterly filing deadline.",
    categories: ["publication"],
    strategicImportance: 40,
    relevance: 60,
    confidence: 90,
    novelty: 50,
    evidenceQuality: 85,
    facts: [],
    observations: [],
    assumptions: [],
    implications: [],
    risks: [],
    opportunities: [],
    recommendedActions: [],
    rationale: "The bulletin states the new deadline explicitly.",
    evidenceRefs: [{
      evidenceId: "evidence-1",
      excerpt: "enterprise pricing tier for security teams",
      claim: "The bulletin sets a new filing deadline.",
    }],
  };
  const withCompliance = validateStructuredAnalysisOutput({
    companyOverview: { summary: "Regulator update.", topFacts: [] },
    insights: [{
      ...baseInsight,
      effectiveDate: "2027-01-01",
      jurisdiction: "European Union",
      applicability: "All regulated payment providers",
      complianceType: "mandatory",
      detectedLanguage: "French",
    }],
  }, evidenceFixture());
  assert.ok(withCompliance);
  assert.deepEqual(
    {
      effectiveDate: withCompliance.insights[0].effectiveDate,
      jurisdiction: withCompliance.insights[0].jurisdiction,
      applicability: withCompliance.insights[0].applicability,
      complianceType: withCompliance.insights[0].complianceType,
      detectedLanguage: withCompliance.insights[0].detectedLanguage,
    },
    {
      effectiveDate: "2027-01-01",
      jurisdiction: "European Union",
      applicability: "All regulated payment providers",
      complianceType: "mandatory",
      detectedLanguage: "French",
    },
  );

  const withoutCompliance = validateStructuredAnalysisOutput({
    companyOverview: { summary: "Competitor update.", topFacts: [] },
    insights: [baseInsight],
  }, evidenceFixture());
  assert.ok(withoutCompliance);
  assert.equal(withoutCompliance.insights[0].effectiveDate, null);
  assert.equal(withoutCompliance.insights[0].complianceType, null);

  const withInvalidComplianceType = validateStructuredAnalysisOutput({
    companyOverview: { summary: "Competitor update.", topFacts: [] },
    insights: [{ ...baseInsight, complianceType: "not-a-real-type" }],
  }, evidenceFixture());
  assert.ok(withInvalidComplianceType);
  assert.equal(withInvalidComplianceType.insights[0].complianceType, null);
});

test("industry governance analysis swaps competitor framing for compliance framing", () => {
  const insightSchemaOf = (evidence: CiEvidenceDetail) =>
    (buildEvidenceAnalysisTaskOptions(evidence).outputSchema as unknown as {
      properties: { insights: { items: { required: string[]; properties: Record<string, unknown> } } };
    }).properties.insights.items;

  const governanceEvidence = evidenceFixture({ companyCategory: "industry_governance" });
  const insightSchema = insightSchemaOf(governanceEvidence);
  assert.ok(insightSchema.required.includes("complianceType"));
  assert.ok(insightSchema.required.includes("effectiveDate"));
  assert.ok(insightSchema.required.includes("detectedLanguage"));
  assert.ok(!insightSchema.required.includes("opportunities"));
  assert.ok(!("opportunities" in insightSchema.properties));

  const competitorSchema = insightSchemaOf(evidenceFixture());
  assert.ok(competitorSchema.required.includes("opportunities"));
  assert.ok("opportunities" in competitorSchema.properties);

  const output = {
    companyOverview: {
      summary: "The authority published a new enterprise pricing rule.",
      topFacts: [{
        statement: "A new tier was published.",
        evidenceId: "evidence-1",
        excerpt: "launched a new enterprise pricing tier",
      }],
    },
    insights: [{
      title: "New enterprise reporting duty",
      summary: "Affected entities must report from the effective date.",
      categories: ["regulatory-announcement"],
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
      observations: ["Scope is stated explicitly."],
      assumptions: [],
      implications: ["Reporting processes must be updated."],
      risks: ["Non-compliance penalties."],
      recommendedActions: ["Confirm in-scope entities."],
      rationale: "The source states the duty and its effective date.",
      evidenceRefs: [{
        evidenceId: "evidence-1",
        excerpt: "enterprise pricing tier for security teams",
        claim: "The duty applies to security teams.",
      }],
      effectiveDate: "2027-01-01",
      jurisdiction: "European Union",
      applicability: "Entities operating enterprise security teams.",
      complianceType: "mandatory",
      detectedLanguage: "German",
    }],
  };
  const parsed = validateStructuredAnalysisOutput(output, governanceEvidence);
  assert.ok(parsed);
  assert.deepEqual(Object.fromEntries(
    ["effectiveDate", "jurisdiction", "applicability", "complianceType", "detectedLanguage"]
      .map((field) => [field, parsed.insights[0][field as keyof typeof parsed.insights[0]]]),
  ), {
    effectiveDate: "2027-01-01",
    jurisdiction: "European Union",
    applicability: "Entities operating enterprise security teams.",
    complianceType: "mandatory",
    detectedLanguage: "German",
  });
  assert.deepEqual(parsed.insights[0].opportunities, []);

  assert.equal(
    validateStructuredAnalysisOutput({
      ...output,
      insights: [{ ...output.insights[0], complianceType: "strategic" }],
    }, governanceEvidence),
    null,
  );
});

test("governance processing sends compliance instructions and preserves routing, retries, and failure provenance", async () => {
  const { processEvidence } = loadServerModule<typeof import("../lib/competitive-intelligence/analysis")>(
    "lib/competitive-intelligence/analysis.ts", { "./repository": {}, "../ai-routing/service": {} },
  );
  const saved: Array<Record<string, unknown>> = [];
  const runs: Array<Record<string, unknown>> = [];
  let request: Record<string, unknown> = {};
  const result = await processEvidence("evidence-1", {
    repository: {
      getEvidence: async () => evidenceFixture({ isOfficialSource: true }),
      getCompany: async () => ({ category: "industry_governance" }),
      replaceDeterministicClassifications: async () => {},
      nextAnalysisVersion: async () => 1,
      latestAnalysisForEvidence: async () => null,
      insertAnalysis: async (input: Record<string, unknown>) => { saved.push(input); },
      insertProcessingRun: async (input: Record<string, unknown>) => { runs.push(input); },
    } as never,
    router: { execute: async (input: Record<string, unknown>) => {
      request = input;
      return { status: "unresolved", taskId: "task-1", unresolvedReason: "Provider timed out", failureCode: "PROVIDER_TIMEOUT", attempts: [{}, {}], routing: { policyVersion: "policy-1" } };
    } } as never,
  });
  assert.match(String(request.instructions), /Do not generate opportunities/);
  assert.match(String(request.instructions), /obligations, deadlines, and consequences/);
  assert.match(String(request.instructions), /original source language/);
  const input = request.input as { evidence: { officialSource: boolean }; organisationCategory: string };
  assert.equal(input.evidence.officialSource, true);
  assert.equal(input.organisationCategory, "industry_governance");
  const options = buildEvidenceAnalysisTaskOptions(evidenceFixture());
  assert.equal(request.maxLatencyMs, options.maxLatencyMs);
  assert.equal(request.maxCostUsd, options.maxCostUsd);
  assert.deepEqual(request.retryPolicyOverride, options.retryPolicyOverride);
  assert.equal(request.qualityTier, options.qualityTier);
  assert.equal(saved[0].unresolvedReason, "Provider timed out");
  assert.equal(saved[0].schemaVersion, "1.2.0");
  assert.equal(runs[0].errorCode, "PROVIDER_TIMEOUT");
  assert.equal(result.attemptCount, 2);
});

test("official flags are accepted for governance sources and evidence while competitor captures remain ordinary", async () => {
  const sources: Array<Record<string, unknown>> = [];
  const evidence: Array<Record<string, unknown>> = [];
  let category = "industry_governance";
  const Service = loadCiService();
  const service = new Service({ repository: {
    getCompany: async () => ({ id: "company-1", category, status: "active" }),
    createSource: async (input: Record<string, unknown>) => { sources.push(input); return input; },
    findEvidenceByHash: async () => null,
    insertEvidence: async (input: Record<string, unknown>) => { evidence.push(input); },
    replaceDeterministicClassifications: async () => {},
    insertProcessingRun: async () => {},
  } as never });
  await service.createSource("company-1", { url: "https://regulator.example.com/update", isOfficialSource: "on" });
  await service.capturePlainText({ companyId: "company-1", title: "Rule", content: "Official reporting duty.", isOfficialSource: true });
  assert.equal(sources[0].isOfficialSource, true);
  assert.equal(evidence[0].isOfficialSource, true);
  category = "competitor";
  await service.createSource("company-1", { url: "https://competitor.example.com/update", isOfficialSource: true });
  await service.capturePlainText({ companyId: "company-1", title: "Launch", content: "New product.", isOfficialSource: "on" });
  assert.equal(sources[1].isOfficialSource, false);
  assert.equal(evidence[1].isOfficialSource, false);
});

test("governance insight UI hides commercial labels even when legacy compliance fields are empty", async () => {
  const insight = {
    id: "insight-1", companyName: "Authority", companyCategory: "industry_governance", title: "Reporting duty", summary: "New requirements",
    rationale: "An official rule", status: "active", evidence: [], facts: [], observations: [], assumptions: [], risks: [],
    opportunities: ["Legacy commercial opportunity"], implications: [], recommendedActions: [], categories: [],
    complianceType: null, strategicImportance: 80, relevance: 90, confidence: 90, evidenceQuality: 90, novelty: 70, recency: 90, feedbackScore: 50,
  };
  const child = (props: { children?: ReactNode; title?: string }) => createElement("section", null, props.title, props.children);
  const page = loadServerModule<{ default: (props: { params: Promise<{ insightId: string }> }) => Promise<ReactNode> }>(
    "app/(rail)/competitive-intelligence/insights/[insightId]/page.tsx", {
      "next/link": { __esModule: true, default: child },
      "next/navigation": { notFound: () => { throw new Error("not found"); } },
      "../../../../../lib/competitive-intelligence/repository": { getCiRepository: () => ({ getInsight: async () => insight, listAnnotations: async () => [] }) },
      "../../../../../components/competitive-intelligence-actions": { AnnotationForm: child, ApiActionButton: child, InsightFeedbackForm: child },
      "../../../../../components/competitive-intelligence-ui": { ScoreBreakdown, formatCiDate: () => "date" },
      "../../../../../components/ui": { Badge: child, Section: child },
    },
  );
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ insightId: "insight-1" }) }));
  assert.match(html, /Compliance details/);
  assert.match(html, /Compliance implications/);
  assert.doesNotMatch(html, /Opportunities|Strategic importance|Legacy commercial opportunity/);
  const competitor = renderToStaticMarkup(createElement(ScoreBreakdown, { insight: { ...insight, companyCategory: "competitor" } as never }));
  assert.match(competitor, /Strategic importance/);
});

test("governance briefs omit legacy opportunities while preserving competitor brief sections", async () => {
  let category = "industry_governance";
  let content = "";
  const Service = loadCiService();
  const service = new Service({
    now: () => new Date("2026-09-16T12:00:00Z"),
    repository: {
      getCompany: async () => ({ id: "company-1", name: "Authority", category }),
      listInsights: async () => [{ id: "insight-1", title: "Rule", summary: "New duty", implications: ["Update reporting"], risks: ["Filing penalties"], opportunities: ["Legacy opportunity"], recommendedActions: ["Review scope"] }],
      listEvidence: async () => ["a", "b"].map((hash) => ({ id: hash, normalizedHash: hash, retrievedAt: "2026-09-15", isOfficialSource: true })),
      nextBriefVersion: async () => 1,
      latestBrief: async () => null,
      insertBrief: async (input: { contentMarkdown: string }) => { content = input.contentMarkdown; },
    } as never,
  });
  const generator = service as unknown as { performGenerateBrief: (id: string) => Promise<unknown> };
  await generator.performGenerateBrief("company-1");
  assert.match(content, /## Compliance risks/);
  assert.match(content, /Filing penalties/);
  assert.doesNotMatch(content, /opportunit/i);
  category = "competitor";
  await generator.performGenerateBrief("company-1");
  assert.match(content, /## Risks and opportunities/);
  assert.match(content, /Legacy opportunity/);
  assert.match(content, /## Provenance/);
});

test("a robots.txt bounced to a sign-in page counts as no robots file", async () => {
  const document = await acquirePublicDocument("https://notes.example.com/", {
    fetcher: async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://gitlab.com/users/sign_in" },
        });
      }
      return new Response("<html><title>Notes</title><main>Release 1</main></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    },
  });
  assert.equal(document.status, "captured");
  assert.match(document.normalizedContent, /Release 1/);
});

test("a served robots.txt that returns 403 still blocks", async () => {
  await assert.rejects(
    acquirePublicDocument("https://blocked.example.com/", {
      fetcher: async () => new Response("denied", { status: 403 }),
    }),
    { code: "ROBOTS_BLOCKED" },
  );
});

test("LinkedIn company pages are collected as search snippets, never fetched", async () => {
  const { acquireLinkedInSnippets, isLinkedInCompanyUrl } = await import(
    "../lib/competitive-intelligence/linkedin-snippets"
  );
  assert.equal(isLinkedInCompanyUrl("https://se.linkedin.com/company/vicosight"), true);
  assert.equal(isLinkedInCompanyUrl("https://www.linkedin.com/in/someone"), false);
  const previous = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "test-key";
  try {
    const requested: string[] = [];
    const document = await acquireLinkedInSnippets("https://se.linkedin.com/company/vicosight", {
      fetcher: async (input) => {
        requested.push(String(input));
        return new Response(JSON.stringify({
          results: [
            { title: "Vicosight", url: "https://se.linkedin.com/company/vicosight", content: "Print analytics company in Stockholm." },
            { title: "Other", url: "https://www.linkedin.com/company/unrelated", content: "Unrelated." },
          ],
          usage: { credits: 1 },
        }), { status: 200 });
      },
    });
    assert.deepEqual(requested, ["https://api.tavily.com/search"]);
    assert.equal(document.transport, "search");
    assert.match(document.normalizedContent, /Print analytics/);
    assert.doesNotMatch(document.normalizedContent, /Unrelated/);
    assert.equal(document.providerCredits, 1);
  } finally {
    if (previous === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previous;
  }
});
