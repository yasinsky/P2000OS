import assert from "node:assert/strict";
import test from "node:test";
import { classifyPageType, isListingType, PAGE_TYPE_CONFIDENT, type PageTypeFeatures } from "../lib/competitive-intelligence/page-type";

const base: Omit<PageTypeFeatures, "url"> = { title: "", ogType: null, jsonLdTypes: [], itemCount: 0, dateCount: 0, blockCount: 60, primaryChars: 3_000 };
const classify = (url: string, extra: Partial<PageTypeFeatures> = {}) => classifyPageType({ ...base, url, ...extra });

// Cases taken from pages captured in production (shape of the data, not their text).
test("recognises the page types of real captured sites with confidence", () => {
  const cases: Array<[string, Partial<PageTypeFeatures>, string]> = [
    ["https://newsroom.workiva.com/press-releases", { itemCount: 10, dateCount: 2 }, "press_index"],
    ["https://release-notes.ctrlprint.com/", { dateCount: 12, blockCount: 1500, primaryChars: 183_000 }, "changelog"],
    ["https://support.vicosight.com/", { itemCount: 5, primaryChars: 106, blockCount: 26 }, "help_index"],
    ["https://umbrex.com/resources/company-profiles/workiva/", { ogType: "article", jsonLdTypes: ["WebPage", "ImageObject"], blockCount: 344, primaryChars: 36_000 }, "blog_post"],
    ["https://vicosight.com/", { itemCount: 17, jsonLdTypes: ["WebSite"] }, "home"],
    ["https://vicosight.com/learning-hub", { ogType: "blog", itemCount: 13 }, "blog_index"],
    ["https://vicosight.com/news", { ogType: "blog", itemCount: 15, dateCount: 3 }, "blog_index"],
    ["https://vicosight.com/news/ai-enhanced-corporate-reporting-whitepaper?hsLang=en", { ogType: "article", jsonLdTypes: ["BlogPosting"], itemCount: 14, dateCount: 4 }, "blog_post"],
    ["https://vicosight.com/platform-overview", { itemCount: 15 }, "product"],
  ];
  for (const [url, extra, expected] of cases) {
    const result = classify(url, extra);
    assert.equal(result.type, expected, `${url} -> ${result.type} (${result.confidence}) ${result.signals.join("; ")}`);
    assert.ok(result.confidence >= PAGE_TYPE_CONFIDENT, `${url} confidence ${result.confidence} ${result.signals.join("; ")}`);
  }
});

test("ambiguous pages stay below the confident threshold so a model decides once per template", () => {
  const uncertain: Array<[string, Partial<PageTypeFeatures>]> = [
    ["https://vicosight.com/training-and-webinars?hsLang=en", { itemCount: 12 }],
    ["https://vicosight.com/news/tag/annual-report", { ogType: "blog", itemCount: 17 }],
    ["https://xplir.com/en/news/", { ogType: "article", jsonLdTypes: ["WebPage", "BreadcrumbList"], dateCount: 9, blockCount: 87, primaryChars: 1_396 }],
  ];
  for (const [url, extra] of uncertain) {
    const result = classify(url, extra);
    assert.ok(result.confidence < PAGE_TYPE_CONFIDENT, `${url} -> ${result.type} ${result.confidence} ${result.signals.join("; ")}`);
  }
});

test("a thin or blocked page is other, and a pricing or legal path beats a thin page", () => {
  const thin = classify("https://example.com/x/y", { blockCount: 1, primaryChars: 20 });
  assert.equal(thin.type, "other");
  assert.equal(classify("https://example.com/pricing", { blockCount: 2, primaryChars: 100 }).type, "pricing");
  // A one-block shell is blocked or JavaScript-only: its URL says nothing reliable about the page.
  const shell = classify("https://www.lucanet.com/en/insights/company-news/", { blockCount: 1, primaryChars: 22 });
  assert.equal(shell.type, "other");
  assert.ok(shell.confidence >= PAGE_TYPE_CONFIDENT, "confidently other: no model call is worth making");
  assert.equal(classify("https://example.com/legal/privacy").type, "legal");
});

test("locale prefixes and article metadata are handled; listing types are flagged", () => {
  assert.equal(classify("https://example.com/de/blog").type, "blog_index");
  assert.equal(classify("https://example.com/blog/2026/launch", { jsonLdTypes: ["NewsArticle"] }).type, "blog_post");
  assert.equal(classify("https://community.example.com/t/how-do-i-export/123").type, "forum_thread");
  assert.equal(classify("https://example.com/customers/acme", {}).type, "case_study");
  assert.ok(isListingType("blog_index") && isListingType("changelog") && !isListingType("blog_post"));
});
