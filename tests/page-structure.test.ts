import assert from "node:assert/strict";
import test from "node:test";
import {
  blockIdFor, diffBlocks, findDateInText, parsePageStructure, simhashDistance, simhash32, templateKey, urlPathPattern,
} from "../lib/competitive-intelligence/page-structure";

const chrome = (body: string, head = "") => `<!doctype html><html lang="en"><head><title>Acme Blog</title>${head}</head><body>
<header><nav><a href="/product">Product</a><a href="/pricing">Pricing</a><a href="/blog">Blog</a></nav></header>
${body}
<footer><p>© 2026 Acme Inc.</p><a href="https://www.linkedin.com/company/acme">LinkedIn</a><a href="/privacy">Privacy</a></footer></body></html>`;

const post = (n: number, title: string, date: string) =>
  `<article><h2><a href="/blog/post-${n}-${title.toLowerCase().replace(/\W+/g, "-")}">${title}</a></h2><time datetime="${date}">${date}</time><p>Teaser text for ${title} that explains the announcement in a sentence.</p></article>`;

const blogRoot = chrome(`<main><h1>Acme Blog</h1><div class="posts">${post(1, "Launching Acme Security", "2026-03-04")}${post(2, "Pricing changes for teams", "2026-02-11")}${post(3, "Q1 customer stories", "2026-01-20")}</div></main>`);

test("blog root yields items with URL, title and date, and nav/footer stay out of the primary content", () => {
  const page = parsePageStructure(blogRoot, { url: "https://acme.example/blog" });
  assert.equal(page.items.length, 3);
  assert.equal(page.items[0].title, "Launching Acme Security");
  assert.equal(page.items[0].url, "https://acme.example/blog/post-1-launching-acme-security");
  assert.deepEqual(page.items[0].date && { iso: page.items[0].date.iso, precision: page.items[0].date.precision }, { iso: "2026-03-04", precision: "day" });
  assert.ok(page.blocks.filter((block) => block.region === "nav").every((block) => block.role === "navigation"));
  assert.ok(page.blocks.filter((block) => block.region === "footer").every((block) => block.role === "boilerplate"));
  assert.ok(page.blocks.some((block) => block.region === "main" && block.role === "primary"));
  assert.equal(page.language, "en");
});

test("links carry kind, region, same-site flag and the heading they sit under", () => {
  const html = chrome(`<main><article><h1>Security launch</h1><p>We ship audit trails. <a href="/docs/audit">Read the docs</a></p><a class="btn" href="https://acme.example/demo">Book a demo</a><a href="https://other.example/report">Analyst report</a></article></main>`);
  const page = parsePageStructure(html, { url: "https://acme.example/blog/launch" });
  const byText = (text: string) => page.links.find((link) => link.text === text);
  assert.equal(byText("Book a demo")?.kind, "cta");
  assert.equal(byText("Read the docs")?.kind, "content");
  assert.equal(byText("Read the docs")?.context, "Security launch");
  assert.equal(byText("Analyst report")?.sameSite, false);
  assert.equal(byText("Pricing")?.kind, "navigation");
  assert.equal(byText("LinkedIn")?.kind, "social");
  assert.equal(byText("Privacy")?.kind, "footer");
});

test("a post reads dates and types from metadata and JSON-LD", () => {
  const head = `<meta property="og:type" content="article"><meta property="article:published_time" content="2026-03-04T09:00:00Z"><link rel="canonical" href="/blog/launch"><script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","datePublished":"2026-03-04","dateModified":"2026-03-09"}</script>`;
  const page = parsePageStructure(chrome(`<main><article><h1>Launch</h1><p>Body text of the post with enough words.</p></article></main>`, head), { url: "https://acme.example/blog/launch" });
  assert.equal(page.ogType, "article");
  assert.ok(page.jsonLdTypes.includes("BlogPosting"));
  assert.equal(page.canonicalUrl, "https://acme.example/blog/launch");
  assert.ok(page.dates.some((date) => date.iso === "2026-03-09"));
  assert.equal(page.items.length, 0);
});

test("block IDs ignore case and spacing but change when the text changes", () => {
  assert.equal(blockIdFor("Launching  Acme Security"), blockIdFor("launching acme security"));
  assert.notEqual(blockIdFor("Price is $20 per seat"), blockIdFor("Price is $25 per seat"));
});

test("blocks seen on many pages of a host are boilerplate", () => {
  const first = parsePageStructure(chrome(`<main><p>Unique launch paragraph that is long enough.</p><p>Join our weekly newsletter for product updates.</p></main>`));
  const newsletter = first.blocks.find((block) => block.text.startsWith("Join our weekly"))!;
  const again = parsePageStructure(chrome(`<main><p>Unique launch paragraph that is long enough.</p><p>Join our weekly newsletter for product updates.</p></main>`), { boilerplateBlockIds: new Set([newsletter.id]) });
  assert.equal(again.blocks.find((block) => block.id === newsletter.id)?.role, "boilerplate");
  assert.equal(again.blocks.find((block) => block.text.startsWith("Unique"))?.role, "primary");
});

test("a growing blog root keeps its skeleton and diffs to only the new item", () => {
  const before = parsePageStructure(blogRoot, { url: "https://acme.example/blog" });
  const grown = chrome(`<main><h1>Acme Blog</h1><div class="posts">${post(4, "Acme joins the partner program", "2026-03-20")}${post(1, "Launching Acme Security", "2026-03-04")}${post(2, "Pricing changes for teams", "2026-02-11")}${post(3, "Q1 customer stories", "2026-01-20")}</div></main>`);
  const after = parsePageStructure(grown, { url: "https://acme.example/blog" });
  assert.equal(before.skeletonHash, after.skeletonHash);
  assert.equal(templateKey("https://acme.example/blog", before), templateKey("https://acme.example/blog", after));
  const diff = diffBlocks(before.blocks, after.blocks);
  assert.ok(diff.added.length > 0 && diff.added.every((block) => /partner program|2026-03-20|Teaser text for Acme joins/.test(block.text)));
  assert.equal(diff.removedIds.length, 0);
  assert.ok(diff.unchangedIds.length >= before.blocks.length);
  assert.equal(after.items.length, 4);
});

test("a small edit to a long block is an edit, not a new statement", () => {
  const long = "Acme now offers regional data storage in the EU and the US with audit trails for every enterprise workspace.";
  const a = parsePageStructure(chrome(`<main><p>${long}</p></main>`));
  const b = parsePageStructure(chrome(`<main><p>${long.replace("every", "each")}</p></main>`));
  const diff = diffBlocks(a.blocks, b.blocks, 8);
  assert.equal(diff.added.length, 0);
  assert.equal(diff.edited.length, 1);
  assert.ok(simhashDistance(simhash32(long), simhash32(long)) === 0);
});

test("template keys collapse variable path segments", () => {
  assert.equal(urlPathPattern("https://www.acme.example/blog/2026/how-we-built-the-new-audit-trail-feature"), "acme.example/blog/*/*");
  assert.equal(urlPathPattern("https://acme.example/pricing"), "acme.example/pricing");
  assert.equal(urlPathPattern("https://acme.example/blog/post-number-1"), "acme.example/blog/*");
  assert.equal(urlPathPattern("https://acme.example/resources/company-profiles/workiva"), "acme.example/resources/company-profiles/*");
  assert.equal(urlPathPattern("https://acme.example/product/pricing"), "acme.example/product/pricing");
  assert.equal(urlPathPattern("https://acme.example/training-and-webinars"), "acme.example/training-and-webinars");
  assert.equal(urlPathPattern("https://acme.example/en/news/"), "acme.example/en/news");
});

test("dates in text keep their precision and reject impossible values", () => {
  assert.deepEqual(findDateInText("Posted March 4, 2026"), { iso: "2026-03-04", precision: "day" });
  assert.deepEqual(findDateInText("Released 4 Mar 2026"), { iso: "2026-03-04", precision: "day" });
  assert.deepEqual(findDateInText("Planned for Sept 2026"), { iso: "2026-09", precision: "month" });
  assert.equal(findDateInText("version 2026-13-45"), null);
});

test("consent banners, hidden nodes and scripts never become blocks; broken HTML does not throw", () => {
  const html = `<body><div id="onetrust-banner-sdk"><p>We use cookies on this site.</p></div><div hidden><p>Hidden text block here</p></div><script>var a = "script text"</script><main><p>Visible paragraph with real content.<div>unclosed`;
  const page = parsePageStructure(html);
  const text = page.blocks.map((block) => block.text).join(" ");
  assert.ok(!/cookies|Hidden text|script text/.test(text));
  assert.ok(/Visible paragraph/.test(text));
});

test("the layout fingerprint ignores block counts and order but changes when a kind of block appears", () => {
  const body = (extra: string) => chrome(`<main><h1>Reports</h1><p>First paragraph of the page.</p><p>Second paragraph of the page.</p>${extra}</main>`);
  const base = parsePageStructure(body(""));
  const more = parsePageStructure(body("<p>Third paragraph.</p><p>Fourth paragraph.</p>"));
  const reordered = parsePageStructure(chrome(`<main><p>Second paragraph of the page.</p><h1>Reports</h1><p>First paragraph of the page.</p></main>`));
  assert.equal(base.skeletonHash, more.skeletonHash);
  assert.equal(base.skeletonHash, reordered.skeletonHash);
  assert.notEqual(base.skeletonHash, parsePageStructure(body("<h3>A new heading level</h3>")).skeletonHash);
});
