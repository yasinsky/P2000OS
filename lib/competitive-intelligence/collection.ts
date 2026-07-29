import {
  extractHtmlDocument,
  normalizeEvidenceText,
  sha256,
} from "./content";
import { CiValidationError } from "./types";
import { normalizePublicUrl } from "./validation";

export const CI_FETCH_LIMITS = {
  maxRedirects: 3,
  timeoutMs: 12_000,
  maxResponseBytes: 1_000_000,
  maxRobotsBytes: 64_000,
} as const;

export const CI_FETCH_USER_AGENT =
  "PMMOSCompetitiveIntelligence/1.0 (+https://pmm-os.local/competitive-intelligence)";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface AcquiredDocument {
  status: "captured" | "unchanged";
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  title: string;
  language: string | null;
  originalContent: string;
  normalizedContent: string;
  originalHash: string;
  normalizedHash: string;
}

export class SourceAcquisitionError extends CiValidationError {
  constructor(
    message: string,
    code: string,
    readonly httpStatus: number | null = null,
  ) {
    super(message, code, code === "AUTHENTICATION_REQUIRED" ? 422 : 400);
    this.name = "SourceAcquisitionError";
  }
}

function timeoutSignal(timeoutMs: number) {
  return AbortSignal.timeout(timeoutMs);
}

function normalizePublicFetchUrl(input: string) {
  const resolved = new URL(input);
  const preservesDirectorySlash =
    resolved.pathname.length > 1 && resolved.pathname.endsWith("/");
  const normalized = new URL(normalizePublicUrl(resolved.toString()));
  if (preservesDirectorySlash && !normalized.pathname.endsWith("/")) {
    normalized.pathname = `${normalized.pathname}/`;
  }
  return normalized.toString();
}

async function readBoundedText(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new SourceAcquisitionError(
      "The source is larger than the configured evidence limit.",
      "SOURCE_TOO_LARGE",
      response.status,
    );
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel("response limit exceeded");
      throw new SourceAcquisitionError(
        "The source is larger than the configured evidence limit.",
        "SOURCE_TOO_LARGE",
        response.status,
      );
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

interface RobotsGroup {
  agents: string[];
  rules: Array<{ allow: boolean; path: string }>;
}

export function robotsAllowsPath(
  robotsText: string,
  pathname: string,
  userAgent = CI_FETCH_USER_AGENT,
) {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let seenRule = false;
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      if (!current || seenRule) {
        current = { agents: [], rules: [] };
        groups.push(current);
        seenRule = false;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if ((field === "allow" || field === "disallow") && current) {
      seenRule = true;
      if (value) current.rules.push({ allow: field === "allow", path: value });
    }
  }
  const agent = userAgent.toLowerCase().split(/[ /]/)[0];
  const exact = groups.filter((group) =>
    group.agents.some((candidate) => candidate !== "*" && agent.includes(candidate)),
  );
  const matching = exact.length
    ? exact
    : groups.filter((group) => group.agents.includes("*"));
  const rules = matching.flatMap((group) => group.rules);
  const applicable = rules
    .filter((rule) => pathname.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length);
  return applicable[0]?.allow ?? true;
}

async function assertRobotsAllowed(fetcher: FetchLike, target: URL) {
  let robotsUrl = new URL("/robots.txt", target.origin);
  for (
    let redirectCount = 0;
    redirectCount <= CI_FETCH_LIMITS.maxRedirects;
    redirectCount += 1
  ) {
    let response: Response;
    try {
      response = await fetcher(robotsUrl, {
        headers: { "user-agent": CI_FETCH_USER_AGENT, accept: "text/plain" },
        redirect: "manual",
        signal: timeoutSignal(Math.min(CI_FETCH_LIMITS.timeoutMs, 5_000)),
      });
    } catch {
      return;
    }
    if (response.status === 401 || response.status === 403) {
      throw new SourceAcquisitionError(
        "The site blocks automated source access.",
        "ROBOTS_BLOCKED",
        response.status,
      );
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirectCount === CI_FETCH_LIMITS.maxRedirects) return;
      robotsUrl = new URL(location, robotsUrl);
      continue;
    }
    if (!response.ok) return;
    const text = await readBoundedText(response, CI_FETCH_LIMITS.maxRobotsBytes);
    if (!robotsAllowsPath(text, target.pathname)) {
      throw new SourceAcquisitionError(
        "The source is disallowed by the site’s robots policy.",
        "ROBOTS_BLOCKED",
        response.status,
      );
    }
    return;
  }
}

export async function acquirePublicDocument(
  inputUrl: string,
  options: {
    fetcher?: FetchLike;
    etag?: string | null;
    lastModified?: string | null;
  } = {},
): Promise<AcquiredDocument> {
  const fetcher = options.fetcher ?? fetch;
  const requestedUrl = normalizePublicUrl(inputUrl);
  let currentUrl = requestedUrl;
  await assertRobotsAllowed(fetcher, new URL(currentUrl));

  for (let redirectCount = 0; redirectCount <= CI_FETCH_LIMITS.maxRedirects; redirectCount += 1) {
    let response: Response;
    try {
      const headers = new Headers({
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
        "user-agent": CI_FETCH_USER_AGENT,
      });
      if (options.etag) headers.set("if-none-match", options.etag);
      if (options.lastModified) {
        headers.set("if-modified-since", options.lastModified);
      }
      response = await fetcher(currentUrl, {
        headers,
        redirect: "manual",
        signal: timeoutSignal(CI_FETCH_LIMITS.timeoutMs),
      });
    } catch (error) {
      if (error instanceof SourceAcquisitionError) throw error;
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      throw new SourceAcquisitionError(
        timedOut ? "The source request timed out." : "The source could not be fetched.",
        timedOut ? "SOURCE_TIMEOUT" : "SOURCE_FETCH_FAILED",
      );
    }

    if (response.status === 304) {
      return {
        status: "unchanged",
        requestedUrl,
        finalUrl: currentUrl,
        httpStatus: 304,
        contentType: response.headers.get("content-type"),
        etag: response.headers.get("etag") ?? options.etag ?? null,
        lastModified:
          response.headers.get("last-modified") ?? options.lastModified ?? null,
        title: "",
        language: null,
        originalContent: "",
        normalizedContent: "",
        originalHash: "",
        normalizedHash: "",
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new SourceAcquisitionError(
          "The source returned an invalid redirect.",
          "INVALID_REDIRECT",
          response.status,
        );
      }
      if (redirectCount === CI_FETCH_LIMITS.maxRedirects) {
        throw new SourceAcquisitionError(
          "The source exceeded the redirect limit.",
          "REDIRECT_LIMIT_EXCEEDED",
          response.status,
        );
      }
      currentUrl = normalizePublicFetchUrl(
        new URL(location, currentUrl).toString(),
      );
      await assertRobotsAllowed(fetcher, new URL(currentUrl));
      continue;
    }

    if (response.status === 401 || response.status === 403) {
      throw new SourceAcquisitionError(
        "The source requires authentication or blocks access.",
        "AUTHENTICATION_REQUIRED",
        response.status,
      );
    }
    if (!response.ok) {
      throw new SourceAcquisitionError(
        `The source returned HTTP ${response.status}.`,
        "SOURCE_HTTP_ERROR",
        response.status,
      );
    }

    const contentType = response.headers.get("content-type");
    const supported =
      contentType == null ||
      /^(text\/html|text\/plain|application\/xhtml\+xml)(?:;|$)/i.test(contentType);
    if (!supported) {
      throw new SourceAcquisitionError(
        "This evidence format is not supported in v1.",
        "UNSUPPORTED_CONTENT_TYPE",
        response.status,
      );
    }

    const originalContent = await readBoundedText(
      response,
      CI_FETCH_LIMITS.maxResponseBytes,
    );
    const isHtml =
      contentType == null || /html|xhtml/i.test(contentType);
    const extracted = isHtml
      ? extractHtmlDocument(originalContent)
      : {
          title: new URL(currentUrl).hostname,
          language: null,
          text: normalizeEvidenceText(originalContent),
        };
    if (!extracted.text) {
      throw new SourceAcquisitionError(
        "No readable evidence text could be extracted.",
        "EMPTY_EXTRACTED_CONTENT",
        response.status,
      );
    }
    return {
      status: "captured",
      requestedUrl,
      finalUrl: currentUrl,
      httpStatus: response.status,
      contentType,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      title: extracted.title || new URL(currentUrl).hostname,
      language: extracted.language,
      originalContent,
      normalizedContent: extracted.text,
      originalHash: await sha256(originalContent),
      normalizedHash: await sha256(extracted.text),
    };
  }

  throw new SourceAcquisitionError(
    "The source could not be fetched.",
    "SOURCE_FETCH_FAILED",
  );
}
