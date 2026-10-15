import { CI_DATA_SOURCE_TYPES, CiValidationError, type CiDataSource, type CiDataSourceType } from "./types";
import { normalizePublicUrl } from "./validation";

const MAX_DATA_SOURCES = 30;
const TYPES = new Set<string>(CI_DATA_SOURCE_TYPES.map(([id]) => id));

export function detectDataSourceType(url: string): CiDataSourceType {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "other";
  }
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) return "linkedin";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "instagram";
  return "website";
}

/** Validates user input: public http(s) URLs only, de-duplicated, with the type the user chose (or detected). */
export function normalizeDataSources(value: unknown): CiDataSource[] {
  if (!Array.isArray(value)) throw new CiValidationError("Data sources must be a list.", "INVALID_DATA_SOURCES");
  const result = new Map<string, CiDataSource>();
  for (const item of value.slice(0, MAX_DATA_SOURCES)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const raw = typeof entry.url === "string" ? entry.url.trim() : "";
    if (!raw) continue;
    const url = normalizePublicUrl(raw);
    const type = typeof entry.type === "string" && TYPES.has(entry.type) ? (entry.type as CiDataSourceType) : detectDataSourceType(url);
    result.set(url, { type, url });
  }
  return [...result.values()];
}

/**
 * Stored sources win. Until a company's sources are first edited, they are derived from the
 * profile's URL lists and (for regulators) the recognised official update locations.
 */
export function resolveDataSources(
  stored: CiDataSource[],
  legacy: { websiteUrl: string | null; productUrls: string[]; socialUrls: string[]; updateSourceUrls: string[] },
): CiDataSource[] {
  if (stored.length) return stored;
  const urls = [legacy.websiteUrl, ...legacy.productUrls, ...legacy.updateSourceUrls, ...legacy.socialUrls].filter((url): url is string => Boolean(url));
  return [...new Set(urls)].map((url) => ({ type: detectDataSourceType(url), url }));
}

/** The profile's own URL lists stay in step so existing scans and revisions keep working. */
export function mirrorToProfileUrls(sources: CiDataSource[], websiteUrl: string | null) {
  return {
    productUrls: sources.filter((source) => (source.type === "website" || source.type === "other") && source.url !== websiteUrl).map((source) => source.url),
    socialUrls: sources.filter((source) => source.type === "linkedin" || source.type === "instagram").map((source) => source.url),
  };
}
