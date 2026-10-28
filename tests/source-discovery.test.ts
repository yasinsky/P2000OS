import assert from "node:assert/strict";
import test from "node:test";
import { parseFeed } from "../lib/competitive-intelligence/feed-adapter";
import {
  assessSourceIdentity,
  brandFromTitle,
  classifyCandidate,
  createHostThrottle,
  decideApply,
  detectFeedLinks,
  extractLinks,
  robotsCrawlDelayMs,
  sitemapsFromRobots,
  trustTier,
} from "../lib/competitive-intelligence/source-discovery";

const UA = "PMMOSCompetitiveIntelligence/1.0 (+https://pmm-os.local/competitive-intelligence)";

test("trust tier: own domain and subdomains are A, linked-and-reciprocal B, rest C", () => {
  const base = { websiteUrl: "https://www.tangelo-software.com/", linkedFromOfficial: false, reciprocal: false };
  assert.equal(trustTier({ ...base, candidateUrl: "https://support.tangelo-software.com/hc/en-us/categories/1" }), "A");
  assert.equal(trustTier({ ...base, candidateUrl: "https://tangelo-software.com/resources/" }), "A");
  assert.equal(trustTier({ ...base, candidateUrl: "https://tangelo-software.com.evil.io/", linkedFromOfficial: true }), "C");
  assert.equal(trustTier({ ...base, candidateUrl: "https://other.io/tangelo", linkedFromOfficial: true, reciprocal: true }), "B");
  assert.equal(trustTier({ ...base, candidateUrl: "https://other.io/tangelo" }), "C");
});

test("classification: help center, resources hub and release notes", () => {
  assert.equal(classifyCandidate("https://support.tangelo-software.com/hc/en-us/categories/26814307870492").sourceClass, "support_site");
  assert.equal(classifyCandidate("https://tangelo-software.com/resources/").sourceClass, "blog");
  assert.equal(classifyCandidate("https://release-notes.ctrlprint.com/").sourceClass, "release_notes");
  assert.equal(classifyCandidate("https://www.linkedin.com/company/tangelo-software/posts/").accessMode, "manual_required");
});

test("identity: official-domain page under a different brand is an alias, not a rejection", () => {
  const result = assessSourceIdentity({
    companyName: "Ctrlprint",
    aliases: [],
    tier: "A",
    linkedFromOfficial: true,
    reciprocal: false,
    title: "Vicosight Release Notes",
    text: "This release updates the Vicosight XBRL Tagger with improvements for the Finnish SBR taxonomy.",
  });
  assert.equal(result.verdict, "alias");
  assert.equal(result.aliasCandidate, "Vicosight");
});

test("identity: a known alias confirms the same page", () => {
  const result = assessSourceIdentity({
    companyName: "Ctrlprint", aliases: ["Vicosight"], tier: "A", linkedFromOfficial: true, reciprocal: false,
    title: "Vicosight Release Notes", text: "XBRL Tagger update",
  });
  assert.equal(result.verdict, "confirmed");
});

test("identity: same-name company in another industry is rejected off-domain", () => {
  const result = assessSourceIdentity({
    companyName: "Tangelo", aliases: [], tier: "C", linkedFromOfficial: false, reciprocal: false,
    title: "Tangelo Orchards - fresh citrus", text: "Tangelo oranges shipped nationwide from our family farm.",
  });
  assert.equal(result.verdict, "rejected");
});

test("identity: off-domain page with name and category terms needs reciprocity to be confirmed", () => {
  const input = {
    companyName: "Tangelo", aliases: [], tier: "B" as const, linkedFromOfficial: true,
    title: "Tangelo ESEF partner", text: "Tangelo XBRL tagging for ESEF annual report filing.",
  };
  assert.equal(assessSourceIdentity({ ...input, reciprocal: true }).verdict, "confirmed");
  assert.equal(assessSourceIdentity({ ...input, reciprocal: false }).verdict, "ambiguous");
});

test("brandFromTitle strips generic words", () => {
  assert.equal(brandFromTitle("Vicosight Release Notes"), "Vicosight");
  assert.equal(brandFromTitle("Help Center | Tangelo"), "Tangelo");
});

test("apply gating: only Tier A confirmed collectable allow-listed classes auto-enable", () => {
  const ok = { tier: "A" as const, verdict: "confirmed" as const, score: 85, sourceClass: "support_site" as const, accessMode: "collectable" as const, robotsAllowed: true, autoEnabledSoFar: 0 };
  assert.equal(decideApply(ok), "auto_enable");
  assert.equal(decideApply({ ...ok, tier: "B" }), "review");
  assert.equal(decideApply({ ...ok, verdict: "alias" }), "review");
  assert.equal(decideApply({ ...ok, score: 60 }), "review");
  assert.equal(decideApply({ ...ok, sourceClass: "linkedin" }), "review");
  assert.equal(decideApply({ ...ok, accessMode: "manual_required" }), "review");
  assert.equal(decideApply({ ...ok, autoEnabledSoFar: 8 }), "review");
  assert.equal(decideApply({ ...ok, robotsAllowed: false }), "ignore");
  assert.equal(decideApply({ ...ok, verdict: "rejected" }), "ignore");
});

test("robots helpers: sitemaps and crawl-delay", () => {
  const robots = "User-agent: *\nCrawl-delay: 5\nDisallow: /admin\nSitemap: /sitemap.xml\n\nUser-agent: PMMOSCompetitiveIntelligence\nCrawl-delay: 30\n";
  assert.deepEqual(sitemapsFromRobots(robots, "https://example.com/"), ["https://example.com/sitemap.xml"]);
  assert.equal(robotsCrawlDelayMs(robots, UA), 10_000, "specific group wins and is capped");
  assert.equal(robotsCrawlDelayMs("User-agent: *\nCrawl-delay: 5\n", UA), 5_000);
  assert.equal(robotsCrawlDelayMs("User-agent: *\nDisallow:\n", UA), null);
});

test("link and feed discovery", () => {
  const html = `<link rel="alternate" type="application/rss+xml" href="/feed.xml"><a href="https://support.example.com/hc">Help</a><a href="/about#team">About</a><a href="mailto:a@b.c">m</a>`;
  assert.deepEqual(detectFeedLinks(html, "https://example.com/"), ["https://example.com/feed.xml"]);
  assert.deepEqual(extractLinks(html, "https://example.com/"), ["https://support.example.com/hc", "https://example.com/about"]);
});

test("host throttle spaces requests to one host and leaves other hosts alone", async () => {
  let clock = 0;
  const sleeps: number[] = [];
  const throttle = createHostThrottle({
    minIntervalMs: 2_000,
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
  });
  await throttle.wait("a.com");
  await throttle.wait("b.com");
  await throttle.wait("a.com");
  assert.deepEqual(sleeps, [2_000]);
  throttle.setInterval("a.com", 5_000);
  await throttle.wait("a.com");
  assert.deepEqual(sleeps, [2_000, 5_000]);
});

test("feed parsing: rss, atom, sitemap and sitemap index", () => {
  const rss = `<rss><channel><item><title>v2.1</title><link>/notes/2-1</link><pubDate>Tue, 14 Oct 2025 10:00:00 GMT</pubDate></item></channel></rss>`;
  const parsedRss = parseFeed(rss, "https://example.com/");
  assert.equal(parsedRss?.kind, "rss");
  assert.deepEqual(parsedRss?.entries[0], { url: "https://example.com/notes/2-1", title: "v2.1", publishedAt: "2025-10-14T10:00:00.000Z" });

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Hi &amp; bye</title><link rel="alternate" href="https://example.com/a"/><updated>2026-01-02T00:00:00Z</updated></entry></feed>`;
  const parsedAtom = parseFeed(atom, "https://example.com/");
  assert.equal(parsedAtom?.kind, "atom");
  assert.equal(parsedAtom?.entries[0].title, "Hi & bye");

  const sitemap = `<?xml version="1.0"?><urlset><url><loc>https://example.com/x</loc><lastmod>2026-02-03</lastmod></url><url><loc>https://example.com/x</loc></url></urlset>`;
  const parsedSitemap = parseFeed(sitemap, "https://example.com/");
  assert.equal(parsedSitemap?.kind, "sitemap");
  assert.equal(parsedSitemap?.entries.length, 1, "duplicates collapse");

  const index = `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>`;
  assert.equal(parseFeed(index, "https://example.com/")?.kind, "sitemap_index");
  assert.equal(parseFeed("<html></html>", "https://example.com/"), null);
});
