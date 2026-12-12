import { extractLinks } from "./discovery/gated-downloads";
import { hostOf, registrableDomain } from "./source-discovery";

/**
 * What a company sells, as its support site shows it (pure). A help center groups its articles under a heading per product
 * or feature ("Word Export", "Digital Filing", "Preflight"), and keeps products the homepage no longer markets. This reads
 * those headings from a help center's HTML; the server module supplies the pages. Nothing here fetches.
 */

export interface SupportOffering {
  /** Address of the first article under the heading: a stable page to open and to hide or rename by. */
  url: string;
  name: string;
  /** Articles listed under the heading. */
  articles: number;
}

export interface SupportPageReading {
  sections: SupportOffering[];
  /** Links that look like further categories of the help center. */
  categories: Array<{ name: string; url: string }>;
}

/** Headings that organise a help center rather than name something sold. */
const NOT_AN_OFFERING = /^(admin(istration|istrator)?|troubleshooting|faqs?|frequently asked questions|getting started|general|other|misc(ellaneous)?|billing|account(s)?( (and|&) billing)?|licen[sc](e|ing)s?|security|privacy|release notes?|what'?s new|contact( us)?|support|onboarding|training|webinars?|videos?|glossary|system requirements|installation|installing|download(s)?|updates?|known issues|tips( (and|&) tricks)?|best practices|how[- ]?to|guides?|tutorials?|policies|terms|login|sign[- ]?in|user management|permissions|settings|configuration|setup|set up|home|search|categories|articles|all topics|chat widget|knowledge base|help( cent(er|re))?|support site)$/i;

/** Headings that begin or end in a help topic: "Administrating X", "Troubleshooting the X", "X Resources", "Overview of X and FAQ". */
const HELP_TOPIC_WORDS = /^(administrat\w*|troubleshoot\w*|information about|overview of|user guides?|getting started)\b|\b(faqs?|resources|single sign[- ]on|sso|user guides?)\b/i;

export function isGenericSupportHeading(name: string): boolean {
  const clean = name.replace(/\s+/g, " ").trim();
  return NOT_AN_OFFERING.test(clean) || HELP_TOPIC_WORDS.test(clean);
}

const plain = (value: string) => value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const ARTICLE_NOISE = /\/(login|signin|search|contact|submit-a-request|requests?|community|tag|author|feed)(\/|$)/i;

/** The headings of a help-center page and the articles under each, plus links that lead to more categories. */
export function readSupportPage(html: string, pageUrl: string): SupportPageReading {
  const page = new URL(pageUrl);
  const sections: SupportOffering[] = [];
  const headings = [...html.matchAll(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  headings.forEach((heading, index) => {
    const name = plain(heading[2] ?? "").slice(0, 80);
    if (name.length < 2 || isGenericSupportHeading(name)) return;
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? html.length;
    const own = extractLinks(heading[0], pageUrl);
    const articles = extractLinks(html.slice(start, end), pageUrl)
      .filter((link) => hostOf(link.href) === hostOf(pageUrl) && new URL(link.href).pathname !== page.pathname && !ARTICLE_NOISE.test(new URL(link.href).pathname));
    const unique = [...new Map(articles.map((link) => [link.href, link])).values()];
    // A heading with no articles under it is a page title or a menu label, not a topic.
    if (!unique.length) return;
    sections.push({ url: (own[0]?.href ?? unique[0]!.href).replace(/\/$/, ""), name, articles: unique.length });
  });
  const categories: SupportPageReading["categories"] = [];
  for (const link of extractLinks(html, pageUrl)) {
    if (hostOf(link.href) !== hostOf(pageUrl)) continue;
    const target = new URL(link.href);
    const segments = target.pathname.split("/").filter(Boolean);
    const named = link.text.replace(/\s+/g, " ").trim();
    const looksLikeCategory = /\/(categories|collections|category|sections|topics)\//i.test(target.pathname) || segments.length === 1;
    if (!looksLikeCategory || !named || named.length > 60 || ARTICLE_NOISE.test(target.pathname) || target.pathname === page.pathname || target.pathname === "/") continue;
    categories.push({ name: named, url: `${target.origin}${target.pathname.replace(/\/+$/, "")}` });
  }
  return { sections, categories: [...new Map(categories.map((category) => [category.url, category])).values()] };
}

export interface SiblingPage { url: string; name: string }

/**
 * Pages beside a product page a person added: links on that page to the same site, one level under the same parent path and
 * named like a product ("/support/word-export" → "/support/digital-filing"). A site's own menu lists them, so one added link
 * is enough to find the rest. Help topics (Admin, FAQ) and the page itself are left out. Nothing here fetches.
 */
export function readSiblingPages(html: string, pageUrl: string): SiblingPage[] {
  const page = new URL(pageUrl);
  const own = page.pathname.split("/").filter(Boolean);
  if (!own.length) return [];
  const parent = own.slice(0, -1).join("/").toLowerCase();
  const found = new Map<string, SiblingPage>();
  for (const link of extractLinks(html, pageUrl)) {
    if (hostOf(link.href) !== hostOf(pageUrl)) continue;
    const target = new URL(link.href);
    const segments = target.pathname.split("/").filter(Boolean);
    const name = link.text.replace(/\s+/g, " ").trim();
    if (segments.length !== own.length || segments.slice(0, -1).join("/").toLowerCase() !== parent) continue;
    if (target.pathname.replace(/\/+$/, "") === page.pathname.replace(/\/+$/, "") || ARTICLE_NOISE.test(target.pathname)) continue;
    if (name.length < 2 || name.length > 60 || isGenericSupportHeading(name)) continue;
    const url = `${target.origin}${target.pathname.replace(/\/+$/, "")}`;
    if (!found.has(url.toLowerCase())) found.set(url.toLowerCase(), { url, name });
  }
  return [...found.values()].slice(0, 30);
}

export interface SupportSiteDeps {
  /** The page's HTML and final address, or null when it could not be read. */
  readHtml: (url: string) => Promise<{ html: string; finalUrl: string } | null>;
}

const MAX_CATEGORY_PAGES = 12;
const MAX_OFFERINGS = 40;

/**
 * Reads a help center: the home page, then each category page, and returns one offering per product or feature heading.
 * A category page with no headings of its own and a real name counts as an offering itself. A heading that names a help
 * topic (Admin, Troubleshooting) is not an offering.
 */
export async function readSupportSite(startUrl: string, deps: SupportSiteDeps, startPage?: { html: string; finalUrl: string } | null): Promise<{ offerings: SupportOffering[]; pagesRead: number }> {
  // The page that located the site is passed in, so the home page is not fetched a second time.
  const start = startPage ?? await deps.readHtml(startUrl);
  if (!start) return { offerings: [], pagesRead: 0 };
  const found = new Map<string, SupportOffering>();
  const add = (offering: SupportOffering) => { if (!found.has(offering.url.toLowerCase())) found.set(offering.url.toLowerCase(), offering); };
  const home = readSupportPage(start.html, start.finalUrl);
  home.sections.forEach(add);
  let pagesRead = 1;
  for (const category of home.categories.filter((item) => !isGenericSupportHeading(item.name) || /^other$/i.test(item.name)).slice(0, MAX_CATEGORY_PAGES)) {
    const read = await deps.readHtml(category.url);
    if (!read) continue;
    pagesRead += 1;
    const page = readSupportPage(read.html, read.finalUrl);
    if (page.sections.length) page.sections.forEach(add);
    else if (!isGenericSupportHeading(category.name)) {
      const articles = extractLinks(read.html, read.finalUrl).filter((link) => hostOf(link.href) === hostOf(read.finalUrl) && new URL(link.href).pathname !== new URL(read.finalUrl).pathname && !ARTICLE_NOISE.test(new URL(link.href).pathname));
      const unique = [...new Map(articles.map((link) => [link.href, link])).values()];
      if (unique.length) add({ url: read.finalUrl.replace(/\/$/, ""), name: category.name, articles: unique.length });
    }
  }
  return { offerings: [...found.values()].slice(0, MAX_OFFERINGS), pagesRead };
}

/** Where a company's help center may be: its own site's "support", "help" and "docs" subdomains. */
export function supportSiteCandidates(websiteUrl: string | null, ownedDomains: readonly string[] = []): string[] {
  const roots = new Set<string>();
  const own = websiteUrl ? hostOf(websiteUrl) : null;
  if (own) roots.add(registrableDomain(own));
  for (const domain of ownedDomains) roots.add(registrableDomain(domain));
  return [...roots].flatMap((root) => ["support", "help", "docs"].map((label) => `https://${label}.${root}/`));
}

const STRIPPED_WORDS = /\b(overview|guide|guides|help|support|using|use|introduction|intro|about|features?|module|add-?in|app|the|and|for|with)\b/g;

/** What two names for one thing share: brand words, filler and spacing removed ("Vicosight Track Changes" and "TrackChanges"). */
export function offeringKey(name: string, brandNames: readonly string[] = []): string {
  let value = name.toLowerCase();
  for (const brand of brandNames) {
    const cleaned = brand.trim().toLowerCase();
    if (cleaned.length >= 3) value = value.split(cleaned).join(" ");
  }
  return value.replace(STRIPPED_WORDS, " ").replace(/[^a-z0-9]+/g, "");
}

/** The words that identify a product once brand words and filler are removed ("Using WordExport" → ["WordExport"]). */
export function offeringWords(name: string, brandNames: readonly string[] = []): string[] {
  let value = name;
  for (const brand of brandNames) {
    const cleaned = brand.trim();
    if (cleaned.length >= 3) value = value.replace(new RegExp(cleaned.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  }
  return value.replace(new RegExp(STRIPPED_WORDS.source, "gi"), " ").split(/[\s\-_/]+/).filter(Boolean);
}
