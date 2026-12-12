import assert from "node:assert/strict";
import test from "node:test";
import { deriveCompanyProductSet } from "../lib/competitive-intelligence/company-products";
import { isGenericSupportHeading, offeringKey, readSupportPage, readSupportSite, supportSiteCandidates } from "../lib/competitive-intelligence/support-offerings";

const SUPPORT = "https://support.vicosight.com";
const section = (name: string, articles: string[]) => `<h2>${name}</h2><ul>${articles.map((article) => `<li><a href="/${article}">${article}</a></li>`).join("")}</ul>`;
const other = `<ol><li><a href="/">Support site</a></li></ol><h1>Other</h1>${section("Word Export", ["you-must-enable-wordexport", "using-wordexport"])}${section("Digital Filing", ["submit-esef", "digital-filing-webinar"])}${section("Preflight", ["vicosight-preflight"])}${section("Intelligent Features", ["activation-and-use"])}${section("Troubleshooting", ["fix-it"])}`;

test("a help-center page gives one offering per heading with articles, and leaves out help topics", () => {
  const reading = readSupportPage(other, `${SUPPORT}/other`);
  assert.deepEqual(reading.sections.map((item) => [item.name, item.articles]), [["Word Export", 2], ["Digital Filing", 2], ["Preflight", 1], ["Intelligent Features", 1]]);
  assert.equal(reading.sections[0]!.url, `${SUPPORT}/you-must-enable-wordexport`);
  assert.equal(isGenericSupportHeading("Admin"), true);
  assert.equal(isGenericSupportHeading("Troubleshooting"), true);
  assert.equal(isGenericSupportHeading("XBRL Tagger"), false);
  for (const topic of ["Administrating Vicosight", "Troubleshooting the Tagger", "Tagger Resources", "Overview of Tagging and FAQ", "Information About Validating Your Report", "Single Sign-On (SSO)", "User Guides"]) assert.equal(isGenericSupportHeading(topic), true, topic);
  for (const product of ["Table Tagging", "TextBlock Tagging", "Digital Filing", "Using InCopy", "TrackChanges", "Intelligent Features"]) assert.equal(isGenericSupportHeading(product), false, product);
});

test("the support site is read from its home page and its category pages; a heading without articles is not an offering", async () => {
  const home = `<a href="/other">Other</a><a href="/admin">Admin</a><a href="/document-review">Document Review</a><h2>Empty menu label</h2>`;
  const pages: Record<string, string> = {
    [`${SUPPORT}/`]: home,
    [`${SUPPORT}/other`]: other,
    [`${SUPPORT}/document-review`]: `<h1>Document Review</h1><a href="/how-to-review">How to review</a><a href="/comment-threads">Comment threads</a>`,
  };
  const read: string[] = [];
  const result = await readSupportSite(`${SUPPORT}/`, { readHtml: async (url) => { read.push(url); return pages[url] ? { html: pages[url]!, finalUrl: url } : null; } });
  assert.deepEqual(result.offerings.map((item) => item.name).sort(), ["Digital Filing", "Document Review", "Intelligent Features", "Preflight", "Word Export"]);
  assert.equal(read.includes(`${SUPPORT}/admin`), false, "a generic category is not fetched");
  assert.equal(result.offerings.find((item) => item.name === "Document Review")!.articles, 2);
  assert.deepEqual(await readSupportSite(`${SUPPORT}/`, { readHtml: async () => null }), { offerings: [], pagesRead: 0 });
});

test("two names for one product match once brand words, filler and spacing are removed", () => {
  assert.equal(offeringKey("Vicosight Track Changes", ["Vicosight"]), offeringKey("TrackChanges"));
  assert.equal(offeringKey("Using WordExport"), offeringKey("Word Export"));
  assert.equal(offeringKey("CtrlPrint Document Review", ["Vicosight", "CtrlPrint"]), offeringKey("Document Review"));
  assert.notEqual(offeringKey("Preflight"), offeringKey("Digital Filing"));
  assert.deepEqual(supportSiteCandidates("https://www.vicosight.com/", ["ctrlprint.com"]).slice(0, 2), ["https://support.vicosight.com/", "https://help.vicosight.com/"]);
});

test("a product on the website and the support site ranks first; one only on the support site comes last", () => {
  const site = (path: string) => `https://www.vicosight.com/products/${path}`;
  const result = deriveCompanyProductSet({
    companyName: "Vicosight", brandNames: ["Vicosight", "CtrlPrint"],
    productUrls: [site("document-review"), site("integrate")], manifest: [], evidence: [],
    supportOfferings: [
      { url: `${SUPPORT}/pre`, name: "Preflight", articles: 1 },
      { url: `${SUPPORT}/dr`, name: "CtrlPrint Document Review", articles: 5 },
      { url: `${SUPPORT}/we`, name: "Word Export", articles: 2 },
      { url: `${SUPPORT}/uv`, name: "Using Vicosight", articles: 16 },
    ],
  });
  assert.deepEqual(result.products.map((item) => [item.name, item.sources]), [
    ["Document review", ["website", "support"]],
    ["Integrate", ["website"]],
    ["Preflight", ["support"]],
    ["Word Export", ["support"]],
  ].map(([name, sources]) => [name, sources]));
  assert.equal(result.products[0]!.supportUrl, `${SUPPORT}/dr`);
  assert.equal(result.products[2]!.tagline, "1 support article");
});

test("hiding a support-site product keeps it out, and a person's rename sticks", () => {
  const overrides = [
    { url: `${SUPPORT}/pre`, urlKey: "support.vicosight.com/pre", state: "excluded" as const, name: null, tagline: null, reason: "not_relevant" as const },
    { url: `${SUPPORT}/we`, urlKey: "support.vicosight.com/we", state: "edited" as const, name: "Word export add-in", tagline: null, reason: null },
  ];
  const result = deriveCompanyProductSet({
    companyName: "Vicosight", productUrls: [], manifest: [], evidence: [], overrides,
    supportOfferings: [{ url: `${SUPPORT}/pre`, name: "Preflight", articles: 1 }, { url: `${SUPPORT}/we`, name: "Word Export", articles: 2 }],
  });
  assert.deepEqual(result.products.map((item) => item.name), ["Word export add-in"]);
  assert.deepEqual(result.excluded.map((item) => item.name), ["Preflight"]);
});

test("the home page that located the support site is not fetched again", async () => {
  const home = `<a href="/other">Other</a>`;
  const read: string[] = [];
  const result = await readSupportSite(`${SUPPORT}/`, { readHtml: async (url) => { read.push(url); return url.endsWith("/other") ? { html: other, finalUrl: url } : null; } }, { html: home, finalUrl: `${SUPPORT}/` });
  assert.deepEqual(read, [`${SUPPORT}/other`]);
  assert.equal(result.offerings.length, 4);
});

test("sibling pages beside an added product page are named from the page's own menu", async () => {
  const { readSiblingPages } = await import("../lib/competitive-intelligence/support-offerings");
  const page = `<nav><a href="/support/word-export">Word Export</a><a href="/support/digital-filing/">Digital Filing</a><a href="/support/faq">FAQ</a><a href="/support/preflight/intro">Intro</a><a href="https://other.example/support/x">Elsewhere</a><a href="/support/login">Login</a><a href="/support/digital-filing">Digital Filing again</a></nav>`;
  assert.deepEqual(readSiblingPages(page, `${SUPPORT}/support/word-export`), [{ url: `${SUPPORT}/support/digital-filing`, name: "Digital Filing" }]);
  assert.deepEqual(readSiblingPages(page, `${SUPPORT}/`), []);
});
