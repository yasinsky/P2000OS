import assert from "node:assert/strict";
import test from "node:test";
import type { ModelInvocationResult } from "../lib/ai-providers/adapter";
import type { NormalizedAiTaskRequest } from "../lib/ai-routing/contracts";
import { validateOutput } from "../lib/ai-routing/output-validator";
import { refinedSourceClass } from "../lib/competitive-intelligence/candidate-identity";
import { deriveCompanyProducts } from "../lib/competitive-intelligence/company-products";
import { ciCompetitorRankingSchema, ciOwnProductProfileSchema } from "../lib/competitive-intelligence/competitor-discovery-ai";
import { buildCompetitorDiscoveryQueries, deterministicProductProfile, deterministicRelevance, extractListedNames, productPageSighting, siteProfileText } from "../lib/competitive-intelligence/competitor-discovery";
import { extractHtmlDocument, stripConsentBanners } from "../lib/competitive-intelligence/content";
import { ciEventCandidatesOutputSchema } from "../lib/competitive-intelligence/event-extraction";
import { classifyDiscoverySource, collectCompanyProfileDocuments, homepageFailureReason } from "../lib/competitive-intelligence/profile-scan";
import { conventionalSourceUrls, pageNameFromUrl, siteLanguage, siteSectionOf } from "../lib/competitive-intelligence/site-structure";

const task = (schema: unknown, requiredFields: string[]) => ({ outputFormat: "structured", validation: { schema, requiredFields } }) as unknown as NormalizedAiTaskRequest;
const success = (parsedOutput: unknown) => ({ status: "success", parsedOutput }) as unknown as ModelInvocationResult;

test("nullable schema fields accept null and a value: event candidates are no longer rejected by the validator", () => {
  const event = {
    eventDate: "2026-01-13", datePrecision: "day", dateLabel: "Release", dates: [], eventType: "release", appearanceRole: null,
    description: "Docusign unveils next-gen eSignature with AI", context: null, confidence: 92, rationale: "Stated in the release notes.",
    evidence: [{ evidenceId: "e1", evidenceSpanId: "e1:s1" }],
  };
  const result = validateOutput(success({ events: [event] }), task(ciEventCandidatesOutputSchema, ["events"]));
  assert.equal(result.passed, true, result.checks.find((check) => !check.passed)?.message);
  const withValues = validateOutput(success({ events: [{ ...event, context: "Announced at a customer event.", eventType: "event_appearance", appearanceRole: "keynote" }] }), task(ciEventCandidatesOutputSchema, ["events"]));
  assert.equal(withValues.passed, true, withValues.checks.find((check) => !check.passed)?.message);
  const wrong = validateOutput(success({ events: [{ ...event, context: 7 }] }), task(ciEventCandidatesOutputSchema, ["events"]));
  assert.equal(wrong.passed, false);
  assert.match(wrong.checks.find((check) => !check.passed)?.message ?? "", /context must be string or null/);
  for (const [schema, output, fields] of [
    [ciOwnProductProfileSchema, { category: "online GIF maker", summary: "Makes GIFs.", audience: null, searchPhrases: ["online gif maker"], knownCompetitors: [{ name: "Canva", domain: null, reason: "Same job." }] }, ["category"]],
    [ciCompetitorRankingSchema, { competitors: [{ name: "Canva", domain: null, relevance: 90, reason: "Same job.", evidenceUrls: [] }] }, ["competitors"]],
  ] as const) {
    assert.equal(validateOutput(success(output), task(schema, [...fields])).passed, true);
  }
});

test("a page's place in the site structure decides its class, in several languages", () => {
  const cases: Array<[string, string]> = [
    ["https://www.docusign.com/products/agreement-preparation", "product_pages"],
    ["https://www.docusign.com/products/electronic-signature/features/sms-whatsapp-delivery", "product_pages"],
    ["https://www.docusign.com/en-gb/solutions/hr", "product_pages"],
    ["https://example.nl/producten/planner", "product_pages"],
    ["https://example.de/produkte/crm", "product_pages"],
    ["https://example.com/pricing", "product_pages"],
    ["https://www.docusign.com/releases", "release_notes"],
    ["https://www.docusign.com/releases/roadmap", "release_notes"],
    ["https://example.com/products/release-notes", "release_notes"],
    ["https://example.nl/nieuws/nieuwe-functie", "newsroom"],
    ["https://example.de/aktuelles", "newsroom"],
    ["https://example.fr/actualit%C3%A9s/lancement", "newsroom"],
    ["https://example.de/karriere", "careers"],
    ["https://example.nl/vacatures", "careers"],
    ["https://example.com/blog/post", "blog"],
    ["https://example.com/about", "corporate_website"],
  ];
  for (const [url, expected] of cases) assert.equal(classifyDiscoverySource(url).sourceClass, expected, url);
  assert.equal(siteSectionOf("https://example.com/company/team"), null);
  assert.equal(pageNameFromUrl("https://www.docusign.com/products/agreement-preparation"), "Agreement preparation");
  assert.equal(pageNameFromUrl("https://www.docusign.com/products/apis"), "APIs");
  assert.equal(pageNameFromUrl("https://www.docusign.com/products/clm"), "CLM");
  assert.equal(pageNameFromUrl("https://www.docusign.com/products"), null);
  // Rows stored as generic website pages are upgraded on read; a specific class is kept.
  assert.equal(refinedSourceClass("corporate_website", "https://www.docusign.com/products/identify"), "product_pages");
  assert.equal(refinedSourceClass("blog", "https://www.docusign.com/products/identify"), "blog");
});

test("conventional paths follow the site language", () => {
  assert.equal(siteLanguage("https://example.nl/", null), "nl");
  assert.equal(siteLanguage("https://example.com/", "de-DE"), "de");
  assert.equal(siteLanguage("https://example.io/", "ja"), "en");
  const urls = conventionalSourceUrls("https://example.nl/", "nl", ["newsroom", "careers"]);
  assert.deepEqual(urls.map((item) => item.url), ["https://example.nl/nieuws", "https://example.nl/vacatures", "https://example.nl/news", "https://example.nl/werken-bij"]);
});

test("products are read from the product section, with the page's own tagline", () => {
  const products = deriveCompanyProducts({
    companyName: "Docusign",
    productUrls: ["https://www.docusign.com/releases"],
    manifest: [
      { url: "https://www.docusign.com/products", sourceClass: "corporate_website" },
      { url: "https://www.docusign.com/products/clm", sourceClass: "corporate_website" },
      { url: "https://www.docusign.com/products/agreement-preparation", sourceClass: "corporate_website" },
      { url: "https://www.docusign.com/company/about", sourceClass: "corporate_website" },
    ],
    evidence: [{
      url: "https://www.docusign.com/products/clm", title: "Contract Lifecycle Management | Docusign",
      html: "<html><head><title>Contract Lifecycle Management | Docusign</title><meta name='description' content='Automate the contract lifecycle from draft to renewal. Trusted by legal teams.'></head></html>",
    }],
  });
  assert.deepEqual(products.map((product) => [product.name, product.tagline, product.declared]), [
    ["Agreement preparation", null, false],
    ["CLM", "Automate the contract lifecycle from draft to renewal.", false],
  ]);
});

test("cookie banners and pop-ups never become evidence text", () => {
  const html = `<html><head><title>Acme</title></head><body>
    <div id="onetrust-consent-sdk"><div class="ot-sdk-row"><p>We use cookies to improve your experience.</p><button>Accept all</button><button>Reject all</button></div></div>
    <div class="cookie-banner"><div><span>This site uses cookies</span></div></div>
    <main><h1>Contract software</h1><p>Released version 4 on 12 March 2026.</p></main>
    <div class="newsletter-popup"><p>Subscribe to our newsletter</p></div></body></html>`;
  const text = extractHtmlDocument(html).text;
  assert.match(text, /Released version 4 on 12 March 2026/);
  assert.doesNotMatch(text, /cookies|Accept all|Subscribe to our newsletter/i);
  assert.match(stripConsentBanners("<div class='hero'><p>Our cookie policy explained</p></div>"), /cookie policy explained/, "ordinary content that mentions cookies is kept");
});

test("without AI, the site's own tagline gives the category and the queries", () => {
  const site = siteProfileText("<title>Acme | The analytics platform for finance teams</title><meta name='description' content='Close the books faster.'>");
  const profile = deterministicProductProfile("Acme", site);
  assert.equal(profile.category, "analytics platform for finance teams");
  const queries = buildCompetitorDiscoveryQueries("Acme", profile, { dismissed: [], accepted: [], seeds: ["Ledgerly"] });
  assert.equal(queries[0].method, "category_search");
  assert.ok(queries.some((query) => query.method === "known_competitor" && query.query.includes("Ledgerly")));
  assert.ok(queries.length <= 8);
  // No tagline and no seeds: the brand-name queries remain the fallback.
  assert.equal(buildCompetitorDiscoveryQueries("Acme", deterministicProductProfile("Acme", null))[0].query, '"Acme" alternatives');
  assert.deepEqual(extractListedNames("Our picks: 1. Canva 2) Adobe Express 3. Acme", "Acme"), ["Canva", "Adobe Express"]);
  assert.equal(productPageSighting({ title: "10 best GIF makers", url: "https://techsite.example/blog/best", content: "" }, null), null);
  assert.equal(productPageSighting({ title: "Free GIF Maker | Canva", url: "https://www.canva.com/create/gif-maker/", content: "" }, null)?.name, "Canva");
  const candidate = { methods: ["comparison_search" as const], occurrenceCount: 1, citations: [{ url: "https://a.example/list", title: "", method: "comparison_search" as const }] };
  assert.ok(deterministicRelevance(candidate, new Set(["https://a.example/list"])) < deterministicRelevance(candidate));
});

test("a homepage that blocks the plain fetch is read through the browser fallback, and a blocked scan explains what to do", async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("blocked", { status: 403 });
    return new Response("blocked", { status: 403 });
  }) as typeof fetch;
  await assert.rejects(() => collectCompanyProfileDocuments("https://walled.example/", { fetcher, probeConventionalPaths: false }), (error: { code?: string }) => error.code === "ROBOTS_BLOCKED");
  const attempted: string[] = [];
  const collection = await collectCompanyProfileDocuments("https://walled.example/", {
    fetcher,
    probeConventionalPaths: false,
    blockedPageFallback: async (url, errorCode) => {
      attempted.push(`${errorCode} ${url}`);
      const html = url === "https://walled.example/"
        ? "<html><head><title>Walled</title></head><body><h1>Walled</h1><a href='/products/alpha'>Alpha</a><a href='/blog'>Blog</a></body></html>"
        : `<html><head><title>${url}</title></head><body><p>Page body for ${url}</p></body></html>`;
      return {
        status: "captured", requestedUrl: url, finalUrl: url, httpStatus: 200, contentType: "text/html", etag: null, lastModified: null,
        title: "Walled", language: "en", originalContent: html, normalizedContent: `Walled ${url}`, originalHash: `o:${url}`, normalizedHash: `n:${url}`,
        transport: "browserless", providerCredits: 1,
      };
    },
  });
  assert.equal(attempted[0], "ROBOTS_BLOCKED https://walled.example/");
  assert.deepEqual(collection.documents.map((document) => [new URL(document.canonicalUrl).pathname, document.sourceClass]).sort(), [["/", "corporate_website"], ["/blog", "blog"], ["/products/alpha", "product_pages"]]);
  assert.ok(collection.documents.every((document) => document.acquired.transport === "browserless"));
  const reason = homepageFailureReason("ROBOTS_BLOCKED", "SEARCH_DISCOVERY_FAILED");
  assert.match(reason, /blocks automated access/);
  assert.match(reason, /add source URLs yourself/);
});
