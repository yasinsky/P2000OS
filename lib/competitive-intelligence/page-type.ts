/**
 * Page type classification (phase 2 of the page-understanding work). A deterministic pass over
 * the URL and the parsed structure gives a type and a confidence; anything below the confident
 * threshold is left for a model to settle once per template (page-type-ai.ts), never per page.
 */

export const PAGE_TYPES = [
  "home", "product", "pricing", "landing",
  "blog_index", "blog_post", "press_index", "press_release", "case_study_index", "case_study",
  "changelog", "help_index", "help_article", "docs_reference", "forum_index", "forum_thread",
  "careers", "legal", "about", "other",
] as const;

export type PageType = (typeof PAGE_TYPES)[number];
export type PageTypeSource = "heuristic" | "ai" | "manual" | "template";

/** Pages that list other pages: the unit to follow is the item, not the listing prose. */
const LISTING_TYPES: ReadonlySet<PageType> = new Set(["blog_index", "press_index", "case_study_index", "help_index", "forum_index", "changelog"]);
export const isListingType = (type: PageType) => LISTING_TYPES.has(type);

/**
 * How signal extraction reads a listing page, by its type. The list of items stands in for the prose:
 * titles for news, blog and press roots (each new article is read from its own page); title plus the opening
 * lines for changelogs (the important change comes first); and only the items about the company's products
 * for help and forum indexes.
 */
export type ListingReadMode = "titles" | "lead" | "products";
export const LISTING_READ_MODE: Partial<Record<PageType, ListingReadMode>> = {
  blog_index: "titles", press_index: "titles", case_study_index: "titles",
  changelog: "lead", help_index: "products", forum_index: "products",
};
export const LISTING_PAGE_TYPES = Object.keys(LISTING_READ_MODE) as PageType[];

export const PAGE_TYPE_CONFIDENT = 0.7;

/** What the classifier needs; satisfied by a parsed page or by a stored ci_page_structures row. */
export interface PageTypeFeatures {
  url: string;
  title: string;
  ogType: string | null;
  jsonLdTypes: string[];
  itemCount: number;
  dateCount: number;
  blockCount: number;
  primaryChars: number;
}

export interface PageTypeResult {
  type: PageType;
  confidence: number;
  signals: string[];
}

const LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/;
const BLOG_TOKENS = new Set(["blog", "insights", "articles", "resources", "learning-hub", "learning", "stories", "perspectives", "news", "knowledge-center"]);
const WEAK_BLOG_TOKENS = new Set(["news", "resources"]);
const LISTING_SEGMENTS = new Set(["tag", "tags", "category", "categories", "topic", "topics", "author", "authors", "page"]);
const POST_JSON_LD = /^(BlogPosting|NewsArticle|Article|TechArticle|Report)$/;

function parts(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const segments = parsed.pathname.toLowerCase().split("/").filter(Boolean);
    while (segments.length > 0 && LOCALE.test(segments[0]) && segments.length > 0) segments.shift();
    return { host, labels: host.split("."), segments };
  } catch {
    return { host: "", labels: [] as string[], segments: [] as string[] };
  }
}

export function classifyPageType(features: PageTypeFeatures): PageTypeResult {
  const { labels, segments } = parts(features.url);
  const scores = new Map<PageType, number>();
  const signals: string[] = [];
  const add = (type: PageType, score: number, signal: string) => {
    scores.set(type, Math.min(0.95, (scores.get(type) ?? 0) + score));
    signals.push(`${type}:${signal}`);
  };
  const first = labels[0] ?? "";
  const depth = segments.length;
  const has = (pattern: RegExp) => segments.some((segment) => pattern.test(segment));
  const jsonLd = (pattern: RegExp) => features.jsonLdTypes.some((type) => pattern.test(type));
  const isPostSignal = features.ogType === "article" || features.jsonLdTypes.some((type) => POST_JSON_LD.test(type));

  if (has(/^(privacy|privacy-policy|terms|terms-of-service|terms-and-conditions|cookies?|cookie-policy|legal|gdpr|dpa|security-policy)$/)) add("legal", 0.9, "legal path");
  if (has(/^(careers?|jobs?|join-us|work-with-us|open-positions)$/) || first === "careers" || first === "jobs" || jsonLd(/^JobPosting$/)) add("careers", 0.85, "careers path or JobPosting");
  if (has(/^(pricing|plans|plans-and-pricing|prices)$/)) add("pricing", 0.85, "pricing path");
  if (/\bpricing\b/i.test(features.title) && scores.has("pricing")) add("pricing", 0.1, "pricing title");
  if (has(/^(about|about-us|company|team|leadership|our-story)$/)) add("about", 0.8, "about path");

  const changelogPath = has(/^(changelog|release-notes|releases|whats-new|what-s-new|product-updates)$/) || /^(release-notes|changelog|updates)$/.test(first);
  if (changelogPath) add("changelog", 0.85, "changelog path or host");
  if (/\b(release notes|changelog|what'?s new)\b/i.test(features.title)) add("changelog", changelogPath ? 0.1 : 0.55, "changelog title");
  if (features.dateCount >= 5 && features.itemCount === 0 && features.blockCount > 150) add("changelog", changelogPath ? 0.2 : 0.35, "many dated entries");

  const helpHost = /^(support|help|kb|knowledge|helpcenter|help-center)$/.test(first);
  const helpPath = has(/^(help|support|help-center|knowledge-base|kb|faq|faqs)$/);
  if (helpHost || helpPath) {
    const index = depth <= (helpHost ? 0 : 1) || (features.itemCount >= 3 && depth <= (helpHost ? 1 : 2));
    add(index ? "help_index" : "help_article", 0.8, helpHost ? "help host" : "help path");
  }
  if (jsonLd(/^FAQPage$/)) add("help_article", 0.5, "FAQPage");
  if (first === "docs" || first === "developers" || first === "developer" || has(/^(docs|documentation|api|api-reference|reference|developers)$/)) add("docs_reference", 0.75, "docs host or path");

  const forumHost = /^(community|forum|forums|discuss|discussions)$/.test(first);
  if (forumHost || has(/^(community|forum|forums|discussions|questions|topic)$/)) add(depth <= (forumHost ? 0 : 1) ? "forum_index" : "forum_thread", 0.75, "forum host or path");
  if (jsonLd(/^(DiscussionForumPosting|QAPage)$/)) add("forum_thread", 0.9, "forum JSON-LD");

  const pressIndex = segments.findIndex((segment) => /^(press|press-releases?|newsroom|media|media-center|press-room)$/.test(segment));
  if (pressIndex >= 0 || first === "newsroom" || first === "press") {
    const after = pressIndex >= 0 ? depth - pressIndex - 1 : depth;
    add(after <= 0 ? "press_index" : "press_release", 0.8, "press path or host");
    if (after <= 0 && features.itemCount >= 3) add("press_index", 0.1, "listed items");
  }

  const caseIndex = segments.findIndex((segment) => /^(case-stud(y|ies)|customer-stories|success-stor(y|ies)|customers)$/.test(segment));
  if (caseIndex >= 0) add(depth - caseIndex - 1 <= 0 ? "case_study_index" : "case_study", 0.8, "case study path");

  const blogIndex = segments.findIndex((segment) => BLOG_TOKENS.has(segment));
  if ((blogIndex >= 0 || /^(blog|news|insights|stories)$/.test(first)) && !scores.has("press_index") && !scores.has("press_release")) {
    const token = blogIndex >= 0 ? segments[blogIndex] : first;
    const weight = WEAK_BLOG_TOKENS.has(token) ? 0.85 : 1;
    const after = blogIndex >= 0 ? segments.slice(blogIndex + 1) : segments;
    if (after.length === 0) {
      add("blog_index", 0.8 * weight, `${token} listing`);
      if (features.itemCount >= 3) add("blog_index", 0.1, "listed items");
    } else if (LISTING_SEGMENTS.has(after[0])) {
      add("blog_index", 0.7 * weight, `${token} tag or category listing`);
    } else {
      add("blog_post", 0.75 * weight, `${token} article path`);
    }
    if (isPostSignal) add("blog_post", after.length === 0 ? 0.35 : 0.15, "article metadata");
  } else if (isPostSignal && depth >= 2) {
    add("blog_post", 0.6, "article metadata");
  }

  if (has(/^(product|products|platform|solutions?|features?|capabilities|platform-overview|how-it-works|integrations)$/) || jsonLd(/^(Product|SoftwareApplication)$/)) add("product", 0.7, "product path or JSON-LD");
  if (has(/^(lp|landing|campaign|get-started|demo|request-demo|contact|contact-us|webinars?)$/)) add("landing", 0.7, "landing path");

  const best = () => [...scores].sort((a, b) => b[1] - a[1]);
  if (depth === 0 && (best()[0]?.[1] ?? 0) < 0.5) add("home", 0.8, "site root");
  // An empty shell (blocked, JavaScript-only) says nothing about its type; only a path that is itself
  // conclusive (pricing, legal, careers) outweighs that.
  const strongest = Math.max(0, ...scores.values());
  if (features.blockCount <= 3 && features.primaryChars < 150 && strongest < 0.85) add("other", 0.95, "empty or blocked page");
  else if (features.primaryChars < 150) add("other", 0.6, "thin page");
  if (scores.size === 0) add("other", 0.3, "no rule matched");

  const ranked = best();
  const [type, top] = ranked[0] as [PageType, number];
  const second = ranked[1]?.[1] ?? 0;
  const confidence = Math.max(0.05, Math.min(0.95, top - (second > top - 0.15 ? 0.2 : 0)));
  return { type, confidence: Number(confidence.toFixed(2)), signals };
}
