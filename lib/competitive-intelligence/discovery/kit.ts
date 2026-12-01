/**
 * Sign-up kit (pure): what an arrived email is, and which link in it carries the file.
 * No network and no storage here; kit-flow.ts and the wiring do that.
 */

export interface KitLink { rawUrl: string; resolvedUrl: string | null; category: string; label: string | null }

export type ArrivalKind = "download" | "confirmation" | "other";

const FILE_URL = /\.pdf(\?|#|$)/i;
const DOWNLOAD_LABEL = /(download|get (the|your|a|my)?\s*(free )?(copy|report|guide|e-?book|white ?paper|case study|checklist|template)|access (the |your )?(report|guide|e-?book|white ?paper)|view (the )?(report|white ?paper|e-?book)|read (the )?(report|guide|e-?book|white ?paper|case study)|click here to (download|access|get))/i;
const CONFIRM_LABEL = /(confirm|verify|activate|complete (your )?(registration|request|subscription)|yes,? (subscribe|i want))/i;
const CONFIRM_TEXT = /(confirm (your )?(email|subscription|registration|request|address)|verify (your )?(email|address)|activate (your )?(account|subscription)|double opt|one more step|click (the )?(link|button) (below )?to (confirm|verify|activate))/i;
const NOT_A_FILE = /(unsubscribe|preferences|opt-?out|privacy|terms|linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com)/i;

const target = (link: KitLink) => link.resolvedUrl ?? link.rawUrl;

function usable(link: KitLink) {
  if (link.category === "unsubscribe" || link.category === "social") return false;
  return !NOT_A_FILE.test(target(link)) && !(link.label && /unsubscribe|manage preferences/i.test(link.label));
}

/**
 * The link most likely to lead to the file: a direct .pdf first, then a button worded as a download. A tracking
 * wrapper is fine when its label says download; the fetch follows it. Returns null when nothing looks like a file.
 */
export function pickDownloadLink(links: readonly KitLink[]): { url: string; label: string | null; direct: boolean } | null {
  let best: { link: KitLink; score: number } | null = null;
  for (const link of links) {
    if (!usable(link)) continue;
    let score = 0;
    if (FILE_URL.test(link.resolvedUrl ?? "") || FILE_URL.test(link.rawUrl)) score += 60;
    if (link.label && DOWNLOAD_LABEL.test(link.label)) score += 35;
    if (link.category === "content") score += 5;
    if (link.label && CONFIRM_LABEL.test(link.label) && score < 60) score -= 30;
    if (score >= 30 && (!best || score > best.score)) best = { link, score };
  }
  return best ? { url: target(best.link), label: best.link.label, direct: FILE_URL.test(target(best.link)) } : null;
}

/** The link that confirms the sign-up, when the email is the double opt-in step. */
export function pickConfirmationLink(links: readonly KitLink[]): { url: string; label: string | null } | null {
  const link = links.find((candidate) => usable(candidate) && candidate.label && CONFIRM_LABEL.test(candidate.label));
  return link ? { url: target(link), label: link.label } : null;
}

/**
 * A download email carries a file link. A confirmation asks for a click first and carries no file. Anything
 * else (a welcome note, a newsletter) is kept as evidence but moves nothing forward.
 */
export function classifyArrival(input: { subject: string | null; bodyText: string | null; links: readonly KitLink[] }): ArrivalKind {
  if (pickDownloadLink(input.links)) return "download";
  const words = `${input.subject ?? ""}\n${(input.bodyText ?? "").slice(0, 2_000)}`;
  if (pickConfirmationLink(input.links) || CONFIRM_TEXT.test(words)) return "confirmation";
  return "other";
}

/** Domain of an address; null when unreadable. */
export function domainOf(address: string | null): string | null {
  const at = address?.lastIndexOf("@") ?? -1;
  if (!address || at < 0) return null;
  return address.slice(at + 1).toLowerCase().replace(/^www\./, "") || null;
}
