import { buyingStageLabel, CI_BUYING_STAGES } from "../stage-prior";

/**
 * Gated-downloads finder (pure). Reads the HTML of listing pages and landing pages and decides which
 * links are downloadable assets, what kind they are, and whether a person has to fill in a form.
 * Banners and pop-ups are not read: an asset is found through the link or button that leads to it
 * ("Download PDF", "Read the case study") on a directory or inside a page.
 */

export const ASSET_TYPES = ["case_study", "whitepaper", "ebook", "report", "datasheet", "guide", "checklist", "webinar", "other"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  case_study: "Customer case", whitepaper: "Whitepaper", ebook: "E-book", report: "Report", datasheet: "Datasheet",
  guide: "Guide", checklist: "Checklist or template", webinar: "Webinar", other: "Download",
};

/** The buying stage an asset of this type usually serves. An expectation for ranking, not a classification. */
const EXPECTED_STAGE: Record<AssetType, string | null> = {
  case_study: "validation_consensus", whitepaper: "solution_exploration", ebook: "problem_identification", report: "problem_identification",
  datasheet: "supplier_selection", guide: "problem_identification", checklist: "requirements_building", webinar: "solution_exploration", other: null,
};

/** Lead-generation content: what vendors put behind a business email. Datasheets are product material and rank last. */
const TYPE_WEIGHT: Record<AssetType, number> = { ebook: 30, report: 28, whitepaper: 28, guide: 22, checklist: 22, case_study: 16, webinar: 14, other: 6, datasheet: 4 };

/** Earlier buying stages are where lead generation does its work, so an asset that serves one ranks higher. */
const STAGE_EARLINESS: Record<string, number> = {
  problem_identification: 14, solution_exploration: 12, requirements_building: 10, supplier_selection: 4, validation_consensus: 2,
};

/** Product and support material is not lead generation, whatever its format. */
const MANUAL_LIKE = /(user[-_ ]?(guide|manual)|admin(istrator)?[-_ ]?guide|install(ation)?|quick[-_ ]?start|getting[-_ ]?started|reference|api[-_ ]?doc|manual|release[-_ ]?notes?|terms|privacy|policy|datasheet|data[-_ ]sheet|spec(ification)?[-_ ]?sheet|troubleshoot|faq|certificate|invoice)/i;
export const isManualLike = (title: string, url: string) => MANUAL_LIKE.test(`${title} ${url}`);

export type Gate = "direct" | "form" | "unknown";

export interface FoundAsset {
  /** The file itself when linked directly, otherwise the page that leads to it. */
  url: string;
  landingUrl: string | null;
  title: string;
  assetType: AssetType;
  gate: Gate;
  foundOn: string;
}

export interface RankedAsset extends FoundAsset {
  score: number;
  expectedStage: string | null;
  reasons: string[];
}

export const MAX_GATED_CANDIDATES = 3;

const decode = (value: string) => value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const plain = (html: string) => decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

export function typeOf(text: string, href: string): AssetType {
  const probe = `${text} ${href}`.toLowerCase();
  if (/case[-_ ]?stud|customer[-_ ]?stor|success[-_ ]?stor|\/customers?\/[^/]+/.test(probe)) return "case_study";
  if (/white[-_ ]?paper/.test(probe)) return "whitepaper";
  if (/e-?book/.test(probe)) return "ebook";
  if (/\b(report|benchmark|survey|state of)\b/.test(probe)) return "report";
  if (/data[-_ ]?sheet|spec[-_ ]?sheet|brochure|one[-_ ]?pager/.test(probe)) return "datasheet";
  if (/checklist|template|playbook|toolkit/.test(probe)) return "checklist";
  if (/\bguide\b|handbook|how[-_ ]to/.test(probe)) return "guide";
  if (/webinar|on[-_ ]?demand|recording/.test(probe)) return "webinar";
  return "other";
}

/** Words on a link or button that promise a file. */
const CTA = /(download|get (the|your|a|our)?\s*(free )?(copy|report|guide|e-?book|white ?paper|case study|checklist|template)|read (the |our )?(full )?(case study|customer story|story|report)|access (the |our )?(report|guide|e-?book|white ?paper)|view (the )?(report|white ?paper|case study)|\bpdf\b)/i;
const RESOURCE_PATH = /\/(resources?|library|whitepapers?|e-?books?|case-stud(y|ies)|customers?|customer-stor(y|ies)|success-stor(y|ies)|stories|reports?|guides?|downloads?)(\/|$)/i;
const FILE_EXTENSION = /\.(pdf)(\?|#|$)/i;
const NOISE_PATH = /\/(login|signin|sign-in|signup|cart|careers?|jobs?|privacy|terms|cookie|legal|contact|pricing|blog\/tag|blog\/category|tag|category|feed)(\/|$)/i;

export interface RawLink { href: string; text: string }

export function extractLinks(html: string, baseUrl: string): RawLink[] {
  const links: RawLink[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[1] ?? "");
    const raw = decode((href?.[1] ?? href?.[2] ?? "").trim());
    if (!raw || /^(#|mailto:|tel:|javascript:)/i.test(raw)) continue;
    let resolved: URL;
    try { resolved = new URL(raw, baseUrl); } catch { continue; }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
    resolved.hash = "";
    const aria = /\baria-label\s*=\s*"([^"]*)"/i.exec(match[1] ?? "")?.[1] ?? "";
    const title = /\btitle\s*=\s*"([^"]*)"/i.exec(match[1] ?? "")?.[1] ?? "";
    const imageAlt = /<img\b[^>]*\balt\s*=\s*"([^"]*)"/i.exec(match[2] ?? "")?.[1] ?? "";
    const text = plain(match[2] ?? "") || decode(aria || title || imageAlt).trim();
    links.push({ href: resolved.toString(), text: text.slice(0, 200) });
  }
  return links;
}

const sameSite = (a: string, b: string) => {
  const root = (value: string) => new URL(value).hostname.replace(/^www\./, "").split(".").slice(-2).join(".");
  try { return root(a) === root(b); } catch { return false; }
};

/**
 * Assets a page offers. A direct file link is `direct`. A button or link whose words promise a file, or that
 * leads into a resources or customers section, is a landing page whose gate is decided later by reading it.
 */
export function findAssets(html: string, pageUrl: string): FoundAsset[] {
  const found = new Map<string, FoundAsset>();
  for (const link of extractLinks(html, pageUrl)) {
    const parsed = new URL(link.href);
    if (NOISE_PATH.test(parsed.pathname)) continue;
    const isFile = FILE_EXTENSION.test(parsed.pathname + parsed.search);
    const promisesFile = CTA.test(link.text);
    const inSection = RESOURCE_PATH.test(parsed.pathname) && parsed.pathname.split("/").filter(Boolean).length >= 2;
    // A link to the page we are already on, or to a bare section root, is navigation, not an asset.
    if (parsed.pathname.replace(/\/$/, "") === new URL(pageUrl).pathname.replace(/\/$/, "")) continue;
    if (!isFile && !promisesFile && !inSection) continue;
    if (!isFile && !sameSite(link.href, pageUrl)) continue;
    if (isManualLike(link.text, link.href)) continue;
    const key = link.href.replace(/\/$/, "");
    const generic = /^(read more|learn more|get started|view|read|pdf)$/i.test(link.text.trim()) || (promisesFile && link.text.trim().split(/\s+/).length <= 6);
    const title = (generic || !link.text ? titleFromUrl(parsed) : link.text).slice(0, 160);
    const asset: FoundAsset = {
      url: link.href, landingUrl: isFile ? null : link.href, title, assetType: typeOf(link.text, link.href),
      gate: isFile ? "direct" : "unknown", foundOn: pageUrl,
    };
    const previous = found.get(key);
    if (!previous || (previous.title.length < asset.title.length && !generic)) found.set(key, asset);
  }
  return [...found.values()];
}

function titleFromUrl(url: URL) {
  const last = url.pathname.split("/").filter(Boolean).pop() ?? url.hostname;
  return decodeURIComponent(last).replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Form builders that gate a download without a visible `<form>` in the static HTML. */
const FORM_EMBEDS = /(hsforms|hbspt\.forms|js\.hsforms|mktoform|marketo|pardot|go\.pardot|typeform\.com|jotform|formstack|wufoo|munchkin|eloqua|elqform)/i;

export interface GateReading { gate: Gate; fileUrl: string | null; title: string | null }

/**
 * What a landing page asks for. An email field or an embedded form builder means a person must sign up.
 * A direct file link on the page without a form means the file is reachable. Neither is `unknown`: the
 * page is probably script-rendered, and a person decides.
 */
export function readGate(html: string, pageUrl: string): GateReading {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const pageTitle = plain(heading ?? title ?? "") || null;
  const hasForm = /<form\b/i.test(html) && /<input\b[^>]*(type\s*=\s*["']?email|name\s*=\s*["']?[^"'>]*e-?mail)/i.test(html);
  const embedded = FORM_EMBEDS.test(html);
  const file = extractLinks(html, pageUrl).find((link) => FILE_EXTENSION.test(new URL(link.href).pathname + new URL(link.href).search));
  if (hasForm || embedded) return { gate: "form", fileUrl: null, title: pageTitle };
  if (file) return { gate: "direct", fileUrl: file.href, title: pageTitle };
  return { gate: "unknown", fileUrl: null, title: pageTitle };
}

/** Pages worth reading for assets: the usual directories, plus section links found on the home page. */
const LISTING_PATHS = ["/customers", "/case-studies", "/customer-stories", "/resources", "/library", "/resources/library", "/whitepapers", "/ebooks", "/reports"];

export function listingTargets(websiteUrl: string, homeHtml: string | null, limit = 6): string[] {
  const origin = new URL(websiteUrl).origin;
  const targets: string[] = [];
  if (homeHtml) {
    for (const link of extractLinks(homeHtml, websiteUrl)) {
      const parsed = new URL(link.href);
      if (!sameSite(link.href, websiteUrl) || NOISE_PATH.test(parsed.pathname)) continue;
      if (/^\/(customers?|case-stud(y|ies)|customer-stories|success-stories|resources?|library|whitepapers?|ebooks?|reports?|guides?)\/?$/i.test(parsed.pathname)) targets.push(`${parsed.origin}${parsed.pathname.replace(/\/$/, "")}`);
    }
  }
  for (const path of LISTING_PATHS) targets.push(`${origin}${path}`);
  return [...new Set(targets)].slice(0, limit);
}

export interface RankContext {
  /** Evidence count per buying stage for this company; absent means no coverage information. */
  stageCounts?: Record<string, number>;
  now: Date;
  /** Canonical or file URLs already stored for the company. */
  storedUrls?: ReadonlySet<string>;
  /** Names and taglines of the products followed for this company: an asset about one of them ranks higher. */
  productTerms?: readonly string[];
}

function yearIn(text: string): number | null {
  const years = [...text.matchAll(/(?:^|[^\d])(20\d{2})(?:[^\d]|$)/g)].map((match) => Number(match[1]));
  return years.length ? Math.max(...years) : null;
}

/**
 * Top three. Score = type weight, recency, how far the stage the asset serves is behind the company's other
 * evidence, and a small bonus for a file that needs no sign-up. Repeating a type is penalised so the three
 * cover different ground (a case, a whitepaper, a datasheet) rather than three e-books.
 */
export function rankAssets(assets: FoundAsset[], context: RankContext, limit = MAX_GATED_CANDIDATES): RankedAsset[] {
  const counts = context.stageCounts;
  const sorted = counts ? CI_BUYING_STAGES.map(([slug]) => counts[slug] ?? 0).sort((a, b) => a - b) : [];
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
  const stored = new Set([...(context.storedUrls ?? [])].map((url) => url.replace(/\/$/, "")));
  const year = context.now.getUTCFullYear();

  const scored: RankedAsset[] = [];
  for (const asset of assets) {
    if (stored.has(asset.url.replace(/\/$/, "")) || (asset.landingUrl && stored.has(asset.landingUrl.replace(/\/$/, "")))) continue;
    const reasons: string[] = [ASSET_TYPE_LABELS[asset.assetType]];
    let score = TYPE_WEIGHT[asset.assetType];
    const stage = EXPECTED_STAGE[asset.assetType];
    // Open files are not lead generation: the person asked for what a business email unlocks.
    if (asset.gate === "direct") continue;
    if (stage && STAGE_EARLINESS[stage]) { score += STAGE_EARLINESS[stage]!; if (STAGE_EARLINESS[stage]! >= 10) reasons.push("Serves an early buying stage"); }
    const about = (context.productTerms ?? []).find((term) => term.length >= 4 && `${asset.title} ${asset.url}`.toLowerCase().includes(term.toLowerCase()));
    if (about) { score += 12; reasons.push(`About a product you follow: ${about}`); }
    if (counts && stage) {
      const have = counts[stage] ?? 0;
      if (have === 0) { score += 14; reasons.push(`No evidence yet for ${buyingStageLabel(stage)?.toLowerCase()}`); }
      else if (have < median) { score += 7; reasons.push(`Little evidence yet for ${buyingStageLabel(stage)?.toLowerCase()}`); }
    }
    const mentioned = yearIn(`${asset.title} ${asset.url}`);
    if (mentioned === year) { score += 10; reasons.push("This year"); }
    else if (mentioned === year - 1) { score += 5; reasons.push("Last year"); }
    else if (mentioned !== null && mentioned < year - 2) { score -= 8; reasons.push("Older"); }
    if (asset.gate === "form") { score += 6; reasons.push("Asks for a business email"); }
    if (asset.gate === "unknown") { score -= 8; reasons.push("Could not tell if it asks for an email"); }
    scored.push({ ...asset, score, expectedStage: stage, reasons });
  }

  const picked: RankedAsset[] = [];
  const pool = [...scored].sort((a, b) => b.score - a.score || a.url.length - b.url.length);
  while (picked.length < limit && pool.length) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    pool.forEach((asset, index) => {
      const repeats = picked.filter((other) => other.assetType === asset.assetType).length;
      const adjusted = asset.score - repeats * 10;
      if (adjusted > bestScore) { bestScore = adjusted; bestIndex = index; }
    });
    picked.push(pool.splice(bestIndex, 1)[0]!);
  }
  return picked;
}

export interface Survey {
  /** Downloads that ask for an email: the targets. */
  gated: number;
  /** Probably gated, but the page could not be read to confirm. */
  unclear: number;
  /** Open files (manuals, datasheets, PDFs with no form): not lead generation, left out. */
  open: number;
  byType: Partial<Record<AssetType, number>>;
  /** Targets per buying stage they usually serve; `none` when the type implies no stage. */
  byStage: Record<string, number>;
  /** Pages read for this survey. A count from a capped crawl is a floor, not the whole site. */
  pagesRead: number;
  landingPagesRead: number;
  /** True when more landing pages were left unread than the budget allowed, so the count may be higher. */
  capped: boolean;
}

/** How many targets there are and what they are, before any ranking. */
export function surveyAssets(assets: readonly FoundAsset[], extra: { pagesRead: number; landingPagesRead: number; capped: boolean }): Survey {
  const survey: Survey = { gated: 0, unclear: 0, open: 0, byType: {}, byStage: {}, ...extra };
  for (const asset of assets) {
    if (asset.gate === "direct") { survey.open += 1; continue; }
    if (asset.gate === "unknown") survey.unclear += 1; else survey.gated += 1;
    survey.byType[asset.assetType] = (survey.byType[asset.assetType] ?? 0) + 1;
    const stage = EXPECTED_STAGE[asset.assetType] ?? "none";
    survey.byStage[stage] = (survey.byStage[stage] ?? 0) + 1;
  }
  return survey;
}

/** Candidates kept for the person to browse. Three are shown first; the rest are the same list, further down. */
export const MAX_KEPT_CANDIDATES = 10;
