import type { AcquiredDocument } from "./collection";

/**
 * Phase 1 of the blocked-site ladder. When a site refuses our crawler (robots rule,
 * bot wall, rate limit) the scan does not end as a failure: it moves to the next
 * compliant route and remembers, per host, which route worked. Nothing here evades
 * a bot wall: every route is a permitted way to the same information (the site's
 * own published feeds, or public search snippets), and robots rules still apply.
 */
export type CaptureRoute = "direct" | "feed" | "search_snippets";

/** Routes tried after the direct fetch, in order. */
export const FALLBACK_ROUTES = ["feed", "search_snippets"] as const;
export type FallbackRoute = (typeof FALLBACK_ROUTES)[number];

/** Blocked hosts are re-probed weekly, not daily. */
export const BLOCKED_RETRY_MS = 7 * 24 * 3_600_000;

export const ROUTE_LABELS: Record<CaptureRoute, string> = {
  direct: "the page itself",
  feed: "the site's own news feed",
  search_snippets: "public search results",
};

/** What a person should read next to evidence from a fallback route. */
export const ROUTE_EVIDENCE_NOTES: Record<FallbackRoute, string> = {
  feed: "Collected from the site's published feed, not from the page itself. It lists headlines and links only.",
  search_snippets: "Snippet only. The page itself was not readable, so this is the short text a search engine shows for it. It is not a full page capture.",
};

export function isBlockedFailure(code: string | null | undefined, httpStatus?: number | null) {
  if (code === "ROBOTS_BLOCKED" || code === "AUTHENTICATION_REQUIRED") return true;
  return code === "SOURCE_HTTP_ERROR" && (httpStatus === 429 || httpStatus === 403);
}

export interface HostRouteEntry {
  host: string;
  state: "blocked" | "ok";
  lastRoute: CaptureRoute | null;
  blockedCode: string | null;
  blockedSince: string | null;
  nextDirectRetryAt: string | null;
}

/**
 * Skip the direct fetch while a blocked host's weekly re-probe is not yet due, unless a person
 * asked for this capture themselves: they are waiting for the real page, and a transport fixed
 * since the last weekly probe would otherwise stay unused for up to a week.
 */
export function shouldTryDirect(entry: HostRouteEntry | null, now: Date, options: { userInitiated?: boolean } = {}) {
  if (options.userInitiated) return true;
  if (!entry || entry.state !== "blocked" || !entry.nextDirectRetryAt) return true;
  return Date.parse(entry.nextDirectRetryAt) <= now.getTime();
}

export function nextDirectRetryAt(now: Date) {
  return new Date(now.getTime() + BLOCKED_RETRY_MS).toISOString();
}

/** Remembered working route first, then the rest in ladder order. */
export function orderedRoutes(entry: HostRouteEntry | null): FallbackRoute[] {
  const remembered = entry?.lastRoute && entry.lastRoute !== "direct" ? entry.lastRoute : null;
  return remembered
    ? [remembered, ...FALLBACK_ROUTES.filter((route) => route !== remembered)]
    : [...FALLBACK_ROUTES];
}

export interface RouteAttempt {
  route: FallbackRoute;
  outcome: "worked" | "nothing_found" | "not_available";
  code?: string;
}

export type RouteRunners = Record<FallbackRoute, () => Promise<AcquiredDocument>>;

export type LadderResult =
  | { ok: true; route: FallbackRoute; document: AcquiredDocument; tried: RouteAttempt[] }
  | { ok: false; tried: RouteAttempt[] };

/** Runs the routes in order and stops at the first that returns readable text. */
export async function runFallbackLadder(
  routes: FallbackRoute[],
  runners: RouteRunners,
): Promise<LadderResult> {
  const tried: RouteAttempt[] = [];
  for (const route of routes) {
    try {
      const document = await runners[route]();
      tried.push({ route, outcome: "worked" });
      return { ok: true, route, document, tried };
    } catch (error) {
      const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "SOURCE_SCAN_FAILED";
      const notAvailable = code === "SEARCH_NOT_CONFIGURED" || code === "ROBOTS_BLOCKED" || code === "AUTHENTICATION_REQUIRED";
      tried.push({ route, outcome: notAvailable ? "not_available" : "nothing_found", code });
    }
  }
  return { ok: false, tried };
}

/** Plain-language account of what was tried, for the Issue Center. */
export function describeBlockedAttempts(tried: RouteAttempt[]) {
  const steps = ["We tried the page itself"];
  for (const attempt of tried) steps.push(`${ROUTE_LABELS[attempt.route]}${attempt.outcome === "not_available" ? " (not available)" : ""}`);
  return `${steps.join(", ")}. None gave us readable content.`;
}

export const BLOCKED_ISSUE_COPY = {
  retryability: "We check this site again automatically once a week. Nothing for you to do unless you want it sooner.",
  primaryAction: "Add the page text yourself",
  nextActionRoute: "/competitive-intelligence/evidence#capture",
} as const;
