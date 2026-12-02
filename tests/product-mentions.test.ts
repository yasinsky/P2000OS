import assert from "node:assert/strict";
import test from "node:test";
import { deriveCompanyProductSet, mentionedProductUrl } from "../lib/competitive-intelligence/company-products";
import { findProductMentions, type MentionDocument } from "../lib/competitive-intelligence/product-mentions";

const BRANDS = ["Vicosight", "CtrlPrint"];
const site = (path: string) => `https://www.vicosight.com/products/${path}`;
const deck: MentionDocument = {
  id: "d1", title: "Sales deck.pptx", source: "upload",
  text: "# Sales deck\n\n## Slide 1\n\nVicosight XBRL Tagger\nTag reports fast\n\n## Slide 2\n\nAgenda\nOur plan\n\n## Slide 3\n\nCtrlPrint Document Review\nReview with the team\n\n## Slide 4\n\nThank you",
};

test("known products are found in slides, brand words and spacing aside", () => {
  const result = findProductMentions([deck], { brandNames: BRANDS, known: [{ name: "Document Review" }, { name: "Integrate" }] });
  assert.deepEqual([...result.known.keys()], ["documentreview"]);
  assert.deepEqual(result.known.get("documentreview")!.sources, ["upload"]);
});

test("a new name needs a clear product heading: a brand-prefixed slide title is one, Agenda and Thank you are not", () => {
  const result = findProductMentions([deck], { brandNames: BRANDS, known: [] });
  assert.deepEqual(result.added.map((item) => item.name).sort(), ["Document Review", "XBRL Tagger"]);
});

test("a stray capitalised word in running text does not become a product", () => {
  const mail: MentionDocument = { id: "m1", title: "Fwd: Catching up", source: "email", text: "Hi,\n\nThanks for the call. We should Integrate with Salesforce and talk to Monday about Pricing.\n\nBest,\nAnna from Vicosight" };
  const result = findProductMentions([mail], { brandNames: BRANDS, known: [] });
  assert.deepEqual(result.added, []);
});

test("a common word that is also a product counts only where written as a name", () => {
  const verb: MentionDocument = { id: "m2", title: "Hello", source: "email", text: "Integrate the data with the ERP.\n\nWe can integrate it later." };
  assert.equal(findProductMentions([verb], { brandNames: BRANDS, known: [{ name: "Integrate" }] }).known.size, 0);
  const named: MentionDocument = { id: "m3", title: "Hello", source: "email", text: "Customers use Vicosight Integrate to connect their ERP." };
  assert.equal(findProductMentions([named], { brandNames: BRANDS, known: [{ name: "Integrate" }] }).known.size, 1);
});

test("an announcement subject and a release note's product name a product", () => {
  const announce: MentionDocument = { id: "m4", title: "Fwd: Introducing Preflight", source: "email", text: "Body." };
  const release: MentionDocument = { id: "r1", title: "Release 4.2", source: "release_notes", product: "Table Tagging", text: "- Fixed a crash." };
  const result = findProductMentions([announce, release], { brandNames: BRANDS, known: [] });
  assert.deepEqual(result.added.map((item) => [item.name, item.sources]).sort(), [["Preflight", ["email"]], ["Table Tagging", ["release_notes"]]]);
});

test("a product named in more source types ranks above one named in fewer; support-only stays last", () => {
  const result = deriveCompanyProductSet({
    companyName: "Vicosight", brandNames: BRANDS, websiteUrl: "https://www.vicosight.com",
    productUrls: [site("document-review"), site("integrate")], manifest: [], evidence: [],
    supportOfferings: [{ url: "https://support.vicosight.com/dr", name: "Document Review", articles: 3 }, { url: "https://support.vicosight.com/pre", name: "Preflight", articles: 1 }],
    documents: [deck, { id: "r1", title: "Release 4.2", source: "release_notes", product: "Table Tagging", text: "Notes" }, { id: "m1", title: "Document Review update", source: "email", text: "## Document Review\n\nNew." }],
  });
  assert.deepEqual(result.products.map((item) => [item.name, item.sources]), [
    ["Document review", ["website", "support", "upload", "email"]],
    ["Integrate", ["website"]],
    ["Table Tagging", ["release_notes"]],
    ["XBRL Tagger", ["upload"]],
    ["Preflight", ["support"]],
  ]);
  assert.equal(result.products[3]!.url, mentionedProductUrl("https://www.vicosight.com", "xbrltagger"));
});

test("hidden products stay hidden, however many files name them, and a rename sticks", () => {
  const url = mentionedProductUrl("https://www.vicosight.com", "xbrltagger");
  const base = { companyName: "Vicosight", brandNames: BRANDS, websiteUrl: "https://www.vicosight.com", productUrls: [site("document-review")], manifest: [], evidence: [], documents: [deck] };
  const hiddenNew = deriveCompanyProductSet({ ...base, overrides: [{ url, urlKey: `www.vicosight.com/mentioned-product/xbrltagger`.replace("www.", ""), state: "excluded", name: null, tagline: null, reason: "not_relevant" }] });
  assert.equal(hiddenNew.products.some((item) => item.name === "XBRL Tagger"), false);
  assert.equal(hiddenNew.excluded.some((item) => item.name === "XBRL Tagger"), true);
  const hiddenKnown = deriveCompanyProductSet({ ...base, productUrls: [], supportOfferings: [{ url: "https://support.vicosight.com/dr", name: "Document Review", articles: 2 }], overrides: [{ url: "https://support.vicosight.com/dr", urlKey: "support.vicosight.com/dr", state: "excluded", name: null, tagline: null, reason: "not_relevant" }] });
  assert.equal(hiddenKnown.products.some((item) => /document review/i.test(item.name)), false);
  const renamed = deriveCompanyProductSet({ ...base, overrides: [{ url, urlKey: "vicosight.com/mentioned-product/xbrltagger", state: "edited", name: "Tagger", tagline: "Tags reports", reason: null }] });
  assert.equal(renamed.products.find((item) => item.url === url)?.name, "Tagger");
});

test("a header repeated on every slide of one deck is not a product, but a heading in two documents is", () => {
  const running: MentionDocument = { id: "d9", title: "Board deck.pptx", source: "upload", text: Array.from({ length: 4 }, (_, i) => `## Slide ${i + 1}\nBoard Update\nBody ${i + 1}.`).join("\n\n") };
  assert.deepEqual(findProductMentions([running], { brandNames: BRANDS, known: [] }).added, []);
  const second: MentionDocument = { id: "d10", title: "Q4 deck.pptx", source: "upload", text: "## Slide 1\nSupply Chain Radar\nBody." };
  const third: MentionDocument = { id: "d11", title: "Kickoff.pptx", source: "upload", text: "## Slide 1\nSupply Chain Radar\nBody." };
  assert.deepEqual(findProductMentions([second, third], { brandNames: BRANDS, known: [] }).added.map((item) => item.name), ["Supply Chain Radar"]);
});

test("a single common word is a product only as a whole heading, after a brand, or before a product noun", () => {
  const known = [{ name: "Review" }];
  const count = (text: string) => findProductMentions([{ id: "x", title: "Note", source: "upload", text }], { brandNames: BRANDS, known }).known.size;
  assert.equal(count("## Slide 1\n\nReview the plan\nWe Review every change"), 0);
  assert.equal(count("Please Review before Friday."), 0);
  assert.equal(count("## Slide 1\n\nReview\nCompare versions"), 1);
  assert.equal(count("Customers use Vicosight Review daily."), 1);
  assert.equal(count("The Review module shows changes."), 1);
});

test("a release-notes heading that opens with the product counts: 'Preflight enhancements', 'Preflight: ...'", () => {
  const known = [{ name: "Preflight" }];
  const count = (text: string) => findProductMentions([{ id: "x", title: "Notes", source: "release_notes", text }], { brandNames: BRANDS, known }).known.size;
  assert.equal(count("## Preflight enhancements\n\nWe expanded checks."), 1);
  assert.equal(count("## Preflight: Nonbreaking spaces detection\n\nScans for U+00A0."), 1);
  assert.equal(count("## Preflight\n\nText."), 1);
  assert.equal(count("## Preflight the plan\n\nText."), 0);
});

test("a product nobody lists is found when release notes keep headlining it, and generic headings are not", () => {
  const note = (id: string, text: string): MentionDocument => ({ id, title: "Vicosight Release Notes", source: "release_notes", text });
  const result = findProductMentions([
    note("r1", "## Preflight enhancements\n\nChecks.\n\n## Bug fixes\n\nx\n\n## Security updates\n\ny\n\n## Note: read this\n\nz"),
    note("r2", "## Preflight: Nonbreaking spaces detection\n\nScans.\n\n## Performance improvements\n\nq"),
  ], { brandNames: BRANDS, known: [] });
  assert.deepEqual(result.added.map((item) => item.name), ["Preflight"]);
});
