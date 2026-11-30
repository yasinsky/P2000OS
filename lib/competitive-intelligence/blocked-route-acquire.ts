import { normalizeEvidenceText, sha256 } from "./content";
import {
  acquirePublicDocument,
  SourceAcquisitionError,
  type AcquiredDocument,
  type FetchLike,
} from "./collection";
import { parseFeed } from "./feed-adapter";
import { runTavilySearch } from "./tavily-discovery";
import { normalizePublicUrl } from "./validation";
import { providerKey } from "../credentials/runtime";
import type { RouteAttempt } from "./blocked-routes";

const FEED_PATHS = ["/feed", "/feed.xml", "/rss.xml", "/atom.xml", "/blog/feed"];
const SNIPPET_LIMIT = 8;

/**
 * Route: the site's own published feed. Goes through the normal collector, so the
 * robots rules and the honest user agent still apply; a host-wide refusal stops the route.
 */
export async function acquireFeedRoute(
  sourceUrl: string,
  options: { fetcher?: FetchLike; robotsOverride?: boolean } = {},
): Promise<AcquiredDocument> {
  const requestedUrl = normalizePublicUrl(sourceUrl);
  for (const path of FEED_PATHS) {
    const feedUrl = new URL(path, requestedUrl).toString();
    try {
      const document = await acquirePublicDocument(feedUrl, options);
      if (document.status !== "captured" || !parseFeed(document.originalContent, document.finalUrl)) continue;
      return { ...document, requestedUrl, captureRoute: "feed" };
    } catch (error) {
      const code = (error as { code?: string }).code;
      // The whole host refuses us: more feed paths would only repeat the refusal.
      if (code === "ROBOTS_BLOCKED" || code === "AUTHENTICATION_REQUIRED") throw error;
    }
  }
  throw new SourceAcquisitionError("The site has no readable public feed.", "EMPTY_EXTRACTED_CONTENT");
}

/** Route: the short public text a search engine shows for the page. Labelled snippet-only. */
export async function acquireSnippetRoute(
  sourceUrl: string,
  options: { fetcher?: FetchLike } = {},
): Promise<AcquiredDocument> {
  const apiKey = providerKey("tavily");
  if (!apiKey) {
    throw new SourceAcquisitionError("Search results are not set up.", "SEARCH_NOT_CONFIGURED");
  }
  const requestedUrl = normalizePublicUrl(sourceUrl);
  const parsed = new URL(requestedUrl);
  const host = parsed.hostname.replace(/^www\./, "");
  const words = parsed.pathname.split("/").filter(Boolean).join(" ").replace(/[-_]+/g, " ");
  const response = await runTavilySearch({
    query: `site:${host} ${words || host}`.trim(),
    apiKey,
    fetcher: options.fetcher as typeof fetch | undefined,
    searchDepth: "basic",
    includeAnswer: false,
    maxResults: SNIPPET_LIMIT,
    includeDomains: [host],
  });
  if (!response) {
    throw new SourceAcquisitionError("The search results could not be retrieved.", "SOURCE_FETCH_FAILED");
  }
  const pathNeedle = parsed.pathname.replace(/\/$/, "").toLowerCase();
  const lines: string[] = [];
  for (const result of response.results ?? []) {
    const content = result.content ? normalizeEvidenceText(result.content) : "";
    if (!result.url || !content) continue;
    let resultUrl: URL;
    try {
      resultUrl = new URL(result.url);
    } catch {
      continue;
    }
    const sameHost = resultUrl.hostname.replace(/^www\./, "") === host;
    // Keep the page itself and pages beneath it; for a home page keep the host's top results.
    const related = !pathNeedle || resultUrl.pathname.toLowerCase().startsWith(pathNeedle);
    if (!sameHost || !related) continue;
    lines.push(`${result.title?.trim() || result.url}\n${result.url}\n${content}`);
  }
  if (!lines.length) {
    throw new SourceAcquisitionError("No public search results were found for this page.", "EMPTY_EXTRACTED_CONTENT");
  }
  const originalContent = lines.join("\n\n");
  const normalizedContent = normalizeEvidenceText(originalContent);
  return {
    status: "captured",
    requestedUrl,
    finalUrl: requestedUrl,
    httpStatus: 200,
    contentType: "text/plain; charset=utf-8",
    etag: null,
    lastModified: null,
    title: `Search snippets · ${host}${parsed.pathname === "/" ? "" : parsed.pathname}`,
    language: null,
    originalContent,
    normalizedContent,
    originalHash: await sha256(originalContent),
    normalizedHash: await sha256(normalizedContent),
    transport: "search",
    providerCredits: response.usage?.credits ?? null,
    captureRoute: "search_snippets",
  };
}

/** A source stayed unreadable after every automatic route; carries what was tried. */
export class BlockedAfterFallbackError extends SourceAcquisitionError {
  constructor(
    code: string,
    httpStatus: number | null,
    readonly tried: RouteAttempt[],
  ) {
    super("The site blocks automated access and no automatic route could read it.", code, httpStatus);
  }
}
