import { logFailure } from "../monitoring";

/**
 * Runs a link refresh after accepted content or products changed. The write that triggered it
 * stands even if linking fails; the result then says the links are stale so the caller can offer
 * a retry (Refresh links stays as recovery). Linking is idempotent and calls no model.
 */
export async function runLinkRefreshAfterWrite(
  companyId: string,
  refresh: (companyId: string) => Promise<{ links: number }>,
): Promise<{ links: number | null; linksStale: boolean }> {
  try {
    return { links: (await refresh(companyId)).links, linksStale: false };
  } catch (error) {
    logFailure("endpoint", "entity_links_refresh", error, { companyId });
    return { links: null, linksStale: true };
  }
}
