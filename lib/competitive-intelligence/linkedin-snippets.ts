import { normalizeEvidenceText, sha256 } from "./content";
import { SourceAcquisitionError, type AcquiredDocument } from "./collection";
import { runTavilySearch } from "./tavily-discovery";
import { normalizePublicUrl } from "./validation";
import { providerKey } from "../credentials/runtime";

const LINKEDIN_SNIPPET_LIMIT = 8;

export function isLinkedInCompanyUrl(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      (host === "linkedin.com" || host.endsWith(".linkedin.com")) &&
      /^\/(?:company|showcase)\/[^/]+/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

// LinkedIn prohibits automated page access (robots.txt and its terms), and its
// company pages are a login wall for anonymous clients. Rather than scraping,
// the public snippets a search engine already indexes for the company page are
// collected as secondary evidence.
export async function acquireLinkedInSnippets(
  inputUrl: string,
  options: { fetcher?: typeof fetch } = {},
): Promise<AcquiredDocument> {
  const apiKey = providerKey("tavily");
  if (!apiKey) {
    throw new SourceAcquisitionError(
      "LinkedIn is collected through search snippets, which needs Tavily to be configured.",
      "SEARCH_NOT_CONFIGURED",
    );
  }
  const requestedUrl = normalizePublicUrl(inputUrl);
  const parsed = new URL(requestedUrl);
  const [, kind, slug] = parsed.pathname.split("/");
  const response = await runTavilySearch({
    query: `site:linkedin.com/${kind}/${slug} ${decodeURIComponent(slug).replace(/[-_]+/g, " ")}`,
    apiKey,
    fetcher: options.fetcher,
    searchDepth: "basic",
    includeAnswer: false,
    maxResults: LINKEDIN_SNIPPET_LIMIT,
    includeDomains: ["linkedin.com"],
  });
  if (!response) {
    throw new SourceAcquisitionError(
      "The LinkedIn search snippets could not be retrieved.",
      "SOURCE_FETCH_FAILED",
    );
  }
  const needle = `/${kind}/${slug}`.toLowerCase();
  const lines: string[] = [];
  for (const result of response.results ?? []) {
    const content = result.content ? normalizeEvidenceText(result.content) : "";
    if (!result.url || !content) continue;
    let path: string;
    try {
      path = new URL(result.url).pathname.toLowerCase();
    } catch {
      continue;
    }
    // Keep the company page and its posts; drop unrelated LinkedIn hits.
    if (!path.includes(needle) && !path.startsWith("/posts/")) continue;
    lines.push(`${result.title?.trim() || result.url}\n${result.url}\n${content}`);
  }
  if (!lines.length) {
    throw new SourceAcquisitionError(
      "No public LinkedIn snippets were found for this company page.",
      "EMPTY_EXTRACTED_CONTENT",
    );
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
    title: `LinkedIn snippets · ${decodeURIComponent(slug)}`,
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
