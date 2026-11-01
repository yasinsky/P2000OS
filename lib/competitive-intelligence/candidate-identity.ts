import { classifyDiscoverySource } from "./profile-scan";
import type { CiSourceClass } from "./types";

/**
 * Whose page is a discovered URL? A shared name proves nothing ("Tangelo" is also a
 * fruit), so only the company's own declared hosts count as official. Everything else
 * stays visible as third-party material with its identity unconfirmed. Pure.
 */

export type CandidateOwnership = "official" | "third_party";

/** Hosts many organisations publish on: only a declared path identifies the company. */
const SHARED_PLATFORM_HOSTS = ["linkedin.com", "youtube.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "github.com", "medium.com"];

/** Classes that live off the company's domain by nature, so they can count for it there. */
export const THIRD_PARTY_BY_NATURE: readonly CiSourceClass[] = ["linkedin", "youtube", "review_site", "business_database", "press_release_service", "web_archive"];

function parts(value: string) {
  try {
    const url = new URL(value);
    return { host: url.hostname.toLowerCase().replace(/^www\./, ""), path: url.pathname.replace(/\/+$/, "").toLowerCase() };
  } catch {
    return null;
  }
}

function onHost(host: string, base: string) {
  return host === base || host.endsWith(`.${base}`);
}

export function candidateOwnership(url: string, officialUrls: ReadonlyArray<string | null | undefined>): CandidateOwnership {
  const candidate = parts(url);
  if (!candidate) return "third_party";
  const official = officialUrls.some((value) => {
    const declared = value ? parts(value) : null;
    if (!declared || !onHost(candidate.host, declared.host)) return false;
    return !SHARED_PLATFORM_HOSTS.some((platform) => onHost(declared.host, platform)) ||
      (declared.path !== "" && (candidate.path === declared.path || candidate.path.startsWith(`${declared.path}/`)));
  });
  return official ? "official" : "third_party";
}

/** Stored scan rows predate the news and press rules: upgrade them on read rather than rewriting history. */
export function refinedSourceClass(stored: CiSourceClass, url: string): CiSourceClass {
  try {
    const current = classifyDiscoverySource(url).sourceClass;
    return current === "newsroom" || current === "press_release_service" ? current : stored;
  } catch {
    return stored;
  }
}
