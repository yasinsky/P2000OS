import assert from "node:assert/strict";
import test from "node:test";
import { runSourceDiscovery } from "../lib/competitive-intelligence/source-discovery-server";
import { createHostThrottle } from "../lib/competitive-intelligence/source-discovery";
import { SourceAcquisitionError, type AcquiredDocument } from "../lib/competitive-intelligence/collection";

function doc(url: string, title: string, html: string): AcquiredDocument {
  return {
    status: "captured", requestedUrl: url, finalUrl: url, httpStatus: 200, contentType: "text/html", etag: null,
    lastModified: null, title, language: "en", originalContent: html, normalizedContent: html.replace(/<[^>]+>/g, " "),
    originalHash: "h", normalizedHash: "n", transport: "direct", providerCredits: null,
  };
}

const pages: Record<string, AcquiredDocument> = {
  "https://tangelo-software.com/": doc("https://tangelo-software.com/", "Tangelo Software", `<a href="https://support.tangelo-software.com/hc/en-us/categories/1">Help</a><a href="/resources/">Resources</a><a href="https://www.linkedin.com/company/tangelo-software/">in</a><a href="/careers">Careers</a>`),
  "https://support.tangelo-software.com/": doc("https://support.tangelo-software.com/", "Tangelo Help Center", `Tangelo XBRL tagging help. <link rel="alternate" type="application/rss+xml" href="/feed.xml"><a href="https://tangelo-software.com">home</a>`),
  "https://tangelo-software.com/resources/": doc("https://tangelo-software.com/resources/", "Resources", `Webinars on ESRS and CSRD. <a href="https://tangelo-software.com">home</a>`),
};

test("discovery auto-enables Tier A confirmed sources, records social, stays within budget and spacing", async () => {
  const requested: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nCrawl-delay: 3\n", { status: 200 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const added: string[] = [];
  let clock = 0;
  const waits: Array<[string, number]> = [];
  const throttle = createHostThrottle({ now: () => clock, sleep: async (ms) => { clock += ms; waits.push(["sleep", ms]); } });
  const result = await runSourceDiscovery({
    company: { id: "c1", name: "Tangelo", websiteUrl: "https://tangelo-software.com/", legalEntities: [] },
    existingCanonicalUrls: new Set(),
    fetcher,
    throttle,
    acquire: async (url) => {
      const page = pages[url];
      if (!page) throw new SourceAcquisitionError("nope", "SOURCE_HTTP_ERROR", 404);
      return page;
    },
    async addSource({ url }) { added.push(url); },
  });
  assert.deepEqual(added.sort(), ["https://support.tangelo-software.com/", "https://tangelo-software.com/resources/"]);
  const support = result.proposals.find((p) => p.url === "https://support.tangelo-software.com/");
  assert.equal(support?.sourceClass, "support_site");
  assert.equal(support?.role, "product_knowledge");
  assert.equal(support?.identity?.verdict, "confirmed");
  assert.deepEqual(support?.feedUrls, ["https://support.tangelo-software.com/feed.xml"]);
  const linkedin = result.proposals.find((p) => p.sourceClass === "linkedin");
  assert.equal(linkedin?.decision, "review");
  assert.ok(!requested.some((url) => url.includes("linkedin")), "LinkedIn is never fetched");
  assert.ok(result.requestsUsed <= 40);
  assert.ok(waits.length > 0, "same-host requests were spaced");
});

test("discovery skips already-registered sources and reports robots-blocked ones as ignored", async () => {
  const result = await runSourceDiscovery({
    company: { id: "c1", name: "Tangelo", websiteUrl: "https://tangelo-software.com/", legalEntities: [] },
    existingCanonicalUrls: new Set(["https://support.tangelo-software.com/"]),
    fetcher: (async () => new Response("", { status: 404 })) as typeof fetch,
    throttle: createHostThrottle({ minIntervalMs: 0 }),
    acquire: async (url) => {
      if (url.includes("/resources/")) throw new SourceAcquisitionError("blocked", "ROBOTS_BLOCKED", 200);
      return pages[url] ?? (() => { throw new SourceAcquisitionError("nope", "SOURCE_HTTP_ERROR", 404); })();
    },
    async addSource() { assert.fail("nothing should be auto-enabled"); },
  });
  assert.ok(!result.proposals.some((p) => p.url === "https://support.tangelo-software.com/"));
  assert.equal(result.proposals.find((p) => p.url.includes("/resources/"))?.decision, "ignore");
});

test("acquirePublicDocument turns an RSS feed into dated evidence lines", async () => {
  const { acquirePublicDocument } = await import("../lib/competitive-intelligence/collection");
  const rss = `<?xml version="1.0"?><rss><channel><title>Vicosight Release Notes</title><item><title>Finnish SBR</title><link>https://release-notes.example.com/finnish</link><pubDate>Tue, 14 Oct 2025 10:00:00 GMT</pubDate></item></channel></rss>`;
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    return new Response(rss, { status: 200, headers: { "content-type": "application/rss+xml" } });
  }) as typeof fetch;
  const document = await acquirePublicDocument("https://release-notes.example.com/feed.xml", { fetcher, renderer: null });
  assert.equal(document.title, "Vicosight Release Notes");
  assert.equal(document.normalizedContent, "2025-10-14 · Finnish SBR · https://release-notes.example.com/finnish");
});

test("discovery retries a rate-limited home page, then falls back to the sitemap, then explains the 429", async () => {
  const base = { company: { id: "c1", name: "Tangelo", websiteUrl: "https://tangelo-software.com/", legalEntities: [] }, existingCanonicalUrls: new Set<string>(), retryDelayMs: 0, throttle: createHostThrottle({ now: () => 0, sleep: async () => {} }), async addSource() {} };
  let homeCalls = 0;
  const limited = async () => { homeCalls += 1; throw new SourceAcquisitionError("The source returned HTTP 429.", "SOURCE_HTTP_ERROR", 429); };
  const sitemap = `<urlset><url><loc>https://tangelo-software.com/resources/a</loc></url></urlset>`;
  const withSitemap = (async (input: RequestInfo | URL) => String(input).endsWith("/sitemap.xml") ? new Response(sitemap, { status: 200 }) : new Response("", { status: 404 })) as typeof fetch;
  const result = await runSourceDiscovery({
    ...base, fetcher: withSitemap,
    acquire: async (url) => (url === "https://tangelo-software.com/" ? limited() : pages[url] ?? Promise.reject(new SourceAcquisitionError("nope", "SOURCE_HTTP_ERROR", 404))),
  });
  assert.equal(homeCalls, 2, "home page retried once");
  assert.ok(result.proposals.length > 0, "sitemap candidates still proposed");

  const empty = (async () => new Response("", { status: 404 })) as typeof fetch;
  await assert.rejects(
    runSourceDiscovery({ ...base, fetcher: empty, acquire: limited }),
    (error: unknown) => error instanceof SourceAcquisitionError && error.code === "SOURCE_RATE_LIMITED",
  );
});

test("discovery falls back to web-search pages (own domain only) when the site blocks the crawler", async () => {
  const throttle = createHostThrottle({ now: () => 0, sleep: async () => {} });
  const empty = (async () => new Response("", { status: 404 })) as typeof fetch;
  const result = await runSourceDiscovery({
    company: { id: "c1", name: "Tangelo", websiteUrl: "https://tangelo-software.com/", legalEntities: [] },
    existingCanonicalUrls: new Set<string>(), retryDelayMs: 0, throttle, fetcher: empty,
    acquire: async (url) => { throw new SourceAcquisitionError("blocked", "SOURCE_HTTP_ERROR", 429); },
    searchPages: async () => ["https://tangelo-software.com/resources/a", "https://evil.example.com/resources/"],
    async addSource() {},
  });
  assert.deepEqual(result.proposals.map((p) => p.url), ["https://tangelo-software.com/resources/"]);
  assert.match(result.proposals[0].note, /web search/);
});
