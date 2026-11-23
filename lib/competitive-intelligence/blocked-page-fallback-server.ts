import { assertWithinMonthlyCap } from "../monthly-cap";
import { workspaceDb } from "../workspace/server";
import { acquiredDocumentFromHtml, robotsAllowsPath, robotsTextFromProviderBody } from "./collection";
import { configuredCaptureTools } from "./doc-discovery/server";
import { D1HostLedger } from "./doc-discovery/repository";
import type { EscalationLevel } from "./doc-discovery/domain";
import type { BlockedPageFallback } from "./profile-scan";

/**
 * Reads a page the direct fetch could not, through a browser-based capture tool:
 * Browserless when configured, otherwise Firecrawl. Rules:
 * - It spends a shared key only inside the workspace's monthly allowance, the same cap
 *   every other paid tool uses (a member's allowance is the one the admin set).
 * - robots.txt is read through the same tool. A Disallow for the page is respected.
 * - When robots.txt itself stays unreadable (a bot wall answers every path), only the
 *   person's own company website is read: it is their site. Other hosts stay blocked.
 * - A host marked "do not scan" is never contacted.
 * Usage is reported per call by the capture tool wrapper (Cost Lab).
 */
const LEVELS: EscalationLevel[] = [1, 3];
const BLOCK_STATUSES = new Set([401, 403, 407, 429, 503]);

export function createBlockedPageFallback(options: { ownCompany: boolean }): BlockedPageFallback | null {
  const tools = configuredCaptureTools();
  const transport = tools.browserless ?? tools.firecrawl;
  if (!transport) return null;
  const db = workspaceDb();
  const ledger = new D1HostLedger(db);
  const robotsByOrigin = new Map<string, Promise<string | null>>();
  const capture = async (url: string) => {
    for (const level of LEVELS) {
      const page = await transport.fetchPage(url, { level }).catch(() => null);
      if (page && !BLOCK_STATUSES.has(page.httpStatus) && page.httpStatus < 400 && page.body.trim()) return page;
    }
    return null;
  };
  return async (url) => {
    const target = new URL(url);
    try {
      // Browserless may hand over to Firecrawl on a limit, so both keys count towards the cap check.
      await assertWithinMonthlyCap(db, new Date(), tools.browserless && tools.firecrawl ? ["browserless", "firecrawl"] : [transport.provider]);
    } catch {
      return null;
    }
    const host = target.hostname.toLowerCase().replace(/^www\./, "");
    if ((await ledger.get(host).catch(() => null))?.doNotScan) return null;
    if (!robotsByOrigin.has(target.origin)) {
      robotsByOrigin.set(target.origin, capture(new URL("/robots.txt", target.origin).toString())
        .then((page) => (page ? robotsTextFromProviderBody(page.body) : null))
        .catch(() => null));
    }
    const robots = await robotsByOrigin.get(target.origin)!;
    if (robots !== null ? !robotsAllowsPath(robots, target.pathname) : !options.ownCompany) return null;
    const page = await capture(url);
    if (!page || !/html|text/i.test(page.contentType)) return null;
    return acquiredDocumentFromHtml({
      requestedUrl: url,
      finalUrl: page.finalUrl || url,
      html: page.body,
      httpStatus: page.httpStatus,
      contentType: page.contentType,
      transport: transport.provider,
      providerCredits: page.credits,
    });
  };
}
