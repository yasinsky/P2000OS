/**
 * Phase 0 baseline for page understanding. Reads a folder of saved HTML pages (the gold set) and
 * reports, per page and per host: tokens under the current extractor versus the structured
 * primary content, how much is site chrome, how many list items were found, and a gold-label
 * stub to fill in by hand (page type, expected item count, main/secondary judgement).
 *
 *   npx tsx scripts/page-structure-baseline.ts <folder-with-html> [--write-gold gold.json]
 *
 * File names should encode the URL: `acme.example__blog__post-1.html` -> https://acme.example/blog/post-1.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractHtmlDocument } from "../lib/competitive-intelligence/content";
import { parsePageStructure, templateKey, type PageStructure } from "../lib/competitive-intelligence/page-structure";

const tokens = (chars: number) => Math.round(chars / 4);

function urlFromName(name: string) {
  const [host, ...rest] = name.replace(/\.html?$/i, "").split("__");
  return `https://${host}/${rest.join("/")}`;
}

async function main() {
  const [folder, ...flags] = process.argv.slice(2);
  if (!folder) throw new Error("Usage: page-structure-baseline.ts <folder-with-html> [--write-gold gold.json]");
  const goldPath = flags[0] === "--write-gold" ? flags[1] : null;
  const files = (await readdir(folder)).filter((name) => /\.html?$/i.test(name)).sort();

  const pages = await Promise.all(files.map(async (name) => {
    const html = await readFile(path.join(folder, name), "utf8");
    const url = urlFromName(name);
    return { name, url, html, host: new URL(url).hostname, legacy: extractHtmlDocument(html).text };
  }));

  // Site chrome per host: a block that appears on at least half of a host's pages (min 3 pages).
  const chrome = new Map<string, Set<string>>();
  for (const host of new Set(pages.map((page) => page.host))) {
    const own = pages.filter((page) => page.host === host);
    if (own.length < 3) continue;
    const counts = new Map<string, number>();
    for (const page of own) for (const id of new Set(parsePageStructure(page.html, { url: page.url }).blocks.map((block) => block.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
    chrome.set(host, new Set([...counts].filter(([, count]) => count >= Math.ceil(own.length / 2)).map(([id]) => id)));
  }

  const rows = pages.map((page) => {
    const structure: PageStructure = parsePageStructure(page.html, { url: page.url, boilerplateBlockIds: chrome.get(page.host) });
    return {
      file: page.name,
      template: templateKey(page.url, structure),
      legacyTokens: tokens(page.legacy.length),
      primaryTokens: tokens(structure.stats.primaryChars),
      chromeShare: structure.stats.totalChars ? Number((structure.stats.boilerplateChars / structure.stats.totalChars).toFixed(2)) : 0,
      blocks: structure.stats.blockCount,
      items: structure.stats.itemCount,
      links: structure.stats.linkCount,
      dates: structure.dates.length,
      jsonLd: structure.jsonLdTypes.join("+"),
    };
  });
  console.table(rows.map((row) => ({ ...row, template: undefined })));

  const total = rows.reduce((sum, row) => ({ legacy: sum.legacy + row.legacyTokens, primary: sum.primary + row.primaryTokens }), { legacy: 0, primary: 0 });
  const templates = new Set(rows.map((row) => row.template));
  console.log(`pages=${rows.length} hosts=${chrome.size || new Set(pages.map((page) => page.host)).size} templates=${templates.size}`);
  console.log(`tokens: legacy=${total.legacy} primary-only=${total.primary} (${total.legacy ? Math.round((1 - total.primary / total.legacy) * 100) : 0}% less to read)`);

  if (goldPath) {
    const gold = rows.map((row) => ({ file: row.file, pageType: null, expectedItems: null, primaryOk: null, notes: "" }));
    await writeFile(goldPath, `${JSON.stringify(gold, null, 2)}\n`);
    console.log(`Gold-label stub written to ${goldPath}: fill pageType, expectedItems and primaryOk by hand.`);
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
