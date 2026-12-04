import { comparableUrl } from "./listing-crawl";
import { ASSET_TYPE_LABELS, extractLinks, findAssets, type AssetType } from "./discovery/gated-downloads";

/**
 * UX-17: documents a captured web page links to ("Download case study"), offered as a deliberate
 * capture, never fetched on their own. Pure: reads the stored HTML of the page, nothing else.
 * A `file` is a direct link to a PDF; a `landing` link leads to a page that may ask for a sign-up
 * form, so it is shown with an honest next step instead of a capture button.
 */

export type PageDocument = {
  url: string; title: string; assetType: AssetType; assetLabel: string;
  kind: "file" | "landing"; linkText: string;
};

export const MAX_PAGE_DOCUMENTS = 12;

export function detectPageDocuments(html: string, pageUrl: string): PageDocument[] {
  let assets: ReturnType<typeof findAssets>;
  try { assets = findAssets(html, pageUrl); } catch { return []; }
  // Provenance keeps the words on the page ("Download case study"), not the title made from the address.
  const textOf = new Map<string, string>();
  for (const link of extractLinks(html, pageUrl)) if (link.text && !textOf.has(link.href)) textOf.set(link.href, link.text);
  return assets.slice(0, MAX_PAGE_DOCUMENTS).map((asset) => ({
    url: asset.url, title: asset.title, assetType: asset.assetType, assetLabel: ASSET_TYPE_LABELS[asset.assetType],
    kind: asset.gate === "direct" ? "file" : "landing", linkText: textOf.get(asset.url) ?? asset.title,
  }));
}

export type PageDocumentState =
  | { state: "available" }
  | { state: "captured"; evidenceId: string };

/** Marks each detected document as already captured when its address matches stored evidence. */
export function withStoredState(documents: PageDocument[], stored: ReadonlyMap<string, string>, selfEvidenceId?: string): Array<PageDocument & PageDocumentState> {
  const byComparable = new Map<string, string>();
  for (const [url, id] of stored) { const key = comparableUrl(url); if (key && !byComparable.has(key)) byComparable.set(key, id); }
  return documents.map((document) => {
    const id = byComparable.get(comparableUrl(document.url) ?? document.url);
    return id && id !== selfEvidenceId ? { ...document, state: "captured" as const, evidenceId: id } : { ...document, state: "available" as const };
  });
}

/** Failure wording that says what happened and what to do next. */
export function documentFailure(error: unknown): { message: string; code: string; blocked: boolean } {
  const message = error instanceof Error ? error.message : "";
  const code = typeof (error as { code?: unknown })?.code === "string" ? String((error as { code: string }).code) : "DOCUMENT_CAPTURE_FAILED";
  if (code === "AUTHENTICATION_REQUIRED" || code === "ROBOTS_BLOCKED") {
    return { blocked: true, code, message: "The site requires a sign-in or does not allow automated access to this file. Download it yourself and add it in Files." };
  }
  if (/did not lead to a PDF/i.test(message)) return { blocked: false, code: "NOT_A_PDF", message: "The link did not lead to a PDF file. Open the link to see what it is; if it is a file, add it in Files." };
  if (/larger than 8 MB/i.test(message)) return { blocked: false, code: "FILE_TOO_LARGE", message: "The file is larger than 8 MB. Download it and add a smaller export in Files, or paste the text you need." };
  if (code === "SOURCE_HTTP_ERROR") return { blocked: false, code: "SOURCE_HTTP_ERROR", message: `${message} The link may have moved; open it to check.` };
  return { blocked: false, code, message: "The document could not be captured. Nothing was saved. Try again, or download it and add it in Files." };
}
