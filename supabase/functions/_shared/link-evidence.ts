// Deterministic link extraction + shape-only classification, shared between
// the Next.js app (lib/email-intake/raw-evidence.ts, imported at build time)
// and the Deno ingestion Edge Function (email-intake-processor/index.ts,
// which cannot import from lib/ at all). This is the canonical home for the
// link-detection regex logic that scripts/harvest-email-links.mjs previously
// forked on its own to drop the production 30-link cap -- extractLinksFromHtml
// below is that same uncapped extraction, factored out instead of duplicated.
import { htmlToSafePlainText } from "./mime-parser.ts";

export type ExtractedEmailLink = {
  label: string | null;
  url: string;
  trackedParameters: string[];
};

export type EmailLinkCategory = "tracking" | "unsubscribe" | "unclassified" | "content" | "social" | "utility";

function decodeAttribute(value: string) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .trim();
}

function validRemoteUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function trackedParameters(value: string) {
  try {
    const url = new URL(value);
    return [...url.searchParams.keys()].filter((key) =>
      key.toLowerCase().startsWith("utm_")
      || ["gclid", "fbclid", "msclkid", "mc_cid", "mc_eid"].includes(key.toLowerCase()),
    );
  } catch {
    return [];
  }
}

// Same link-detection rules the production extractHtmlEvidence has always
// used, minus its .slice(0, 30) -- that cap exists to bound AI-facing input
// size for analysis.ts, not because links past #30 aren't real evidence.
export function extractLinksFromHtml(html: string, plainText: string): ExtractedEmailLink[] {
  const links = new Map<string, ExtractedEmailLink>();
  const anchorPattern = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const url = decodeAttribute(match[1] ?? match[2] ?? match[3] ?? "");
    if (!validRemoteUrl(url)) continue;
    const anchorHtml = match[4] ?? "";
    const imageAltMatch = anchorHtml.match(/<img\b[^>]*?alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const imageAlt = decodeAttribute(imageAltMatch?.[1] ?? imageAltMatch?.[2] ?? imageAltMatch?.[3] ?? "");
    const label = htmlToSafePlainText(anchorHtml).replace(/\s+/g, " ").trim() || imageAlt || null;
    if (!links.has(url)) links.set(url, { label, url, trackedParameters: trackedParameters(url) });
  }
  const visibleUrlPattern = /https?:\/\/[^\s<>"')\]]+/gi;
  for (const match of plainText.matchAll(visibleUrlPattern)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    if (validRemoteUrl(url) && !links.has(url)) links.set(url, { label: null, url, trackedParameters: trackedParameters(url) });
  }
  return [...links.values()];
}

// Anchor text is checked first: the harvested fixture (tests/fixtures/email-links.json)
// shows the same ESP host/path (e.g. link.members.babbel.com/u/nrd.php) serving
// both a "View in browser" tracking link and an "Unsubscribe"/"Manage
// preferences" link -- label text, not URL shape, is what actually separates
// them. Host/path shape is the fallback signal for the dominant ESP
// click-tracking redirect families visible in that same fixture. Anything
// that doesn't match either bucket is left unclassified rather than guessed
// at -- shape-only content/social classification is exactly what D2's
// redirect-first decision rejected.
const UNSUBSCRIBE_LABEL_PATTERN = /unsubscribe|avprenumerera|(manage|update).*(preferences|subscription)|\bpreferences\b|opt[- ]?out|\bexclude\b/i;
const UNSUBSCRIBE_PATH_PATTERN = /unsubscribe|preferences|opt-?out/i;

export function isUnsubscribeLabel(label: string | null): boolean {
  return Boolean(label && UNSUBSCRIBE_LABEL_PATTERN.test(label));
}

const TRACKING_HOST_PATTERN = /^(go|click|track(ing)?|link|info|e|email|mail)\./i;
const TRACKING_PATH_PATTERN = /\/e3t\/|\/u\/(nrd|gm)\.php|\/browserlink\/|\/wf\/click|\/ls\/click|\/rest\/message|\/tracking\/\d+\/click\/|list-manage\.com|mailchi\.mp/i;

export function isTrackingRedirectUrl(value: string | null): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return TRACKING_PATH_PATTERN.test(parsed.href) || TRACKING_HOST_PATTERN.test(parsed.hostname);
  } catch {
    return false;
  }
}

// The "View in browser" link is almost always routed through the exact same
// ESP click-tracking redirect host/path shape as everything else around it
// (that's the whole point -- it's just another tracked link in the same
// template), so without this check it gets swallowed by TRACKING_HOST_PATTERN
// below and never reaches Sequence 2's resolution step. Label wins here, the
// same precedence UNSUBSCRIBE_LABEL_PATTERN already gets.
export const BROWSER_PREVIEW_LABEL_PATTERN = /view.*(in|as)\s*(a\s*|your\s*)?(browser|web\s*page)|view\s*(this\s*(email|message)\s*)?online|trouble\s*viewing|can'?t\s*(see|view)\s*this/i;

export function isBrowserPreviewLabel(label: string | null): boolean {
  return Boolean(label && BROWSER_PREVIEW_LABEL_PATTERN.test(label));
}

// Shape checks shared between classifyEmailLink (pre-fetch) and
// classifyResolvedLink (post-redirect) -- a link can arrive already at one
// of these destinations (an Instagram post, a Google Maps pin, a Calendly
// booking page dropped straight into the email) just as easily as it can
// arrive there via an ESP redirect, so both stages need to recognize them.
//
// Instagram and the scheduling hosts below are additionally near-useless to
// resolve even when they DO show up wrapped in a redirect: both sit behind a
// robots.txt that disallows crawling entirely (instagram.com disallows "*"
// outright; calendar.google.com's `Allow: /$` + `Disallow: /` blocks every
// path but the bare root) -- so classifyEmailLink recognizing them by shape
// up front means Sequence 2 never wastes a fetch on a resolution that is
// guaranteed to fail with ROBOTS_BLOCKED.
const INSTAGRAM_PATH_PATTERN = /^\/(p|reel|tv)\//i;

function isInstagramPost(parsed: URL) {
  return /(^|\.)instagram\.com$/i.test(parsed.hostname) && INSTAGRAM_PATH_PATTERN.test(parsed.pathname);
}

const LINKEDIN_PATH_PATTERN = /^\/(company|in|posts)(\/|$)|^\/feed\/update(\/|$)/i;

function isLinkedInDestination(parsed: URL) {
  return /(^|\.)linkedin\.com$/i.test(parsed.hostname) && LINKEDIN_PATH_PATTERN.test(parsed.pathname);
}

// Map/directions destinations are a real, reachable URL -- so without this
// check they fall into the "content" catch-all -- but they're a
// sender's-address lookup (usually from a signature/footer), not marketing
// content worth capturing and analyzing as evidence.
const MAP_HOST_PATTERN = /(^|\.)(google\.[a-z.]+|goo\.gl|maps\.apple\.com|bing\.com|openstreetmap\.org)$/i;
const MAP_PATH_PATTERN = /^\/maps(\/|$)/i;

function isMapDestination(parsed: URL) {
  if (!MAP_HOST_PATTERN.test(parsed.hostname)) return false;
  if (/(^|\.)google\.[a-z.]+$/i.test(parsed.hostname)) return MAP_PATH_PATTERN.test(parsed.pathname);
  if (/(^|\.)bing\.com$/i.test(parsed.hostname)) return MAP_PATH_PATTERN.test(parsed.pathname);
  return true;
}

// Scheduling/booking links terminate in a calendar widget, not marketing
// content worth capturing.
const SCHEDULING_HOST_PATTERN = /(^|\.)(calendar\.app\.google|calendar\.google\.com|calendly\.com|cal\.com|chilipiper\.com|meetings\.hubspot\.com)$/i;

function isSchedulingDestination(parsed: URL) {
  return SCHEDULING_HOST_PATTERN.test(parsed.hostname);
}

export function classifyEmailLink(link: { url: string; label: string | null }): EmailLinkCategory {
  if (link.label && UNSUBSCRIBE_LABEL_PATTERN.test(link.label)) return "unsubscribe";
  if (isBrowserPreviewLabel(link.label)) return "unclassified";

  try {
    const parsed = new URL(link.url);
    if (isInstagramPost(parsed)) return "social";
    if (isLinkedInDestination(parsed)) return "social";
    if (isMapDestination(parsed)) return "utility";
    if (isSchedulingDestination(parsed)) return "utility";
    if (UNSUBSCRIBE_PATH_PATTERN.test(parsed.pathname)) return "unsubscribe";
    if (TRACKING_PATH_PATTERN.test(parsed.href)) return "tracking";
    if (TRACKING_HOST_PATTERN.test(parsed.hostname)) return "tracking";
  } catch {
    return "unclassified";
  }

  return "unclassified";
}

// D2 Sequence 2: classifies a link's RESOLVED destination (post-redirect),
// not its raw shape -- classifyEmailLink above answers "what does this URL
// look like before following it"; this answers "where did it actually end
// up". Deliberately separate functions since they classify different things
// and run at different pipeline stages (pre-fetch vs post-fetch), though
// they share the shape checks above since a resolved destination can land on
// the same hosts a raw link can point to directly.
export function classifyResolvedLink(finalUrl: string): "content" | "social" | "tracking" | "utility" {
  try {
    const parsed = new URL(finalUrl);
    if (isInstagramPost(parsed)) return "social";
    if (isLinkedInDestination(parsed)) return "social";
    if (isMapDestination(parsed)) return "utility";
    if (isSchedulingDestination(parsed)) return "utility";
    if (TRACKING_PATH_PATTERN.test(parsed.href) || TRACKING_HOST_PATTERN.test(parsed.hostname)) {
      return "tracking";
    }
  } catch {
    // finalUrl comes from resolveRedirectChain, which only ever normalizes
    // to a valid absolute URL -- this branch is unreachable in practice.
  }
  return "content";
}
