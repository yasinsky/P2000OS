import PostalMime from "postal-mime";
import { htmlToSafePlainText } from "../../supabase/functions/_shared/mime-parser";

export type EmailRawArtifactInput = {
  links: Array<{ label: string | null; url: string; trackedParameters: string[] }>;
  images: Array<{ src: string; alt: string | null }>;
  attachments: Array<{ filename: string; contentType: string; byteSize: number }>;
};

function decodeAttribute(value: string) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .trim();
}

function trackedParameters(value: string) {
  try {
    const url = new URL(value);
    return [...url.searchParams.keys()].filter((key) =>
      key.toLowerCase().startsWith("utm_")
      || ["gclid", "fbclid", "msclkid", "mc_cid", "mc_eid"].includes(key.toLowerCase()),
    );
  } catch {
    return [];
  }
}

function validRemoteUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function byteSize(value: unknown) {
  if (value instanceof Uint8Array) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  return typeof value === "string" ? new TextEncoder().encode(value).byteLength : 0;
}

export function extractHtmlEvidence(html: string, plainText: string): Pick<EmailRawArtifactInput, "links" | "images"> {
  const links = new Map<string, EmailRawArtifactInput["links"][number]>();
  const anchorPattern = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const url = decodeAttribute(match[1] ?? match[2] ?? match[3] ?? "");
    if (!validRemoteUrl(url)) continue;
    const label = htmlToSafePlainText(match[4] ?? "").replace(/\s+/g, " ").trim() || null;
    if (!links.has(url)) links.set(url, { label, url, trackedParameters: trackedParameters(url) });
  }
  const visibleUrlPattern = /https?:\/\/[^\s<>"')\]]+/gi;
  for (const match of plainText.matchAll(visibleUrlPattern)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    if (validRemoteUrl(url) && !links.has(url)) links.set(url, { label: null, url, trackedParameters: trackedParameters(url) });
  }
  const images = new Map<string, EmailRawArtifactInput["images"][number]>();
  const imagePattern = /<img\b([^>]*)>/gi;
  for (const match of html.matchAll(imagePattern)) {
    const attributes = match[1] ?? "";
    const srcMatch = attributes.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const src = decodeAttribute(srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "");
    if (!validRemoteUrl(src)) continue;
    const altMatch = attributes.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const alt = decodeAttribute(altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? "") || null;
    if (!images.has(src)) images.set(src, { src, alt });
  }
  return { links: [...links.values()].slice(0, 30), images: [...images.values()].slice(0, 30) };
}

export async function extractPreservedEmailArtifacts(bytes: ArrayBuffer): Promise<EmailRawArtifactInput> {
  const parsed = await PostalMime.parse(bytes, { attachmentEncoding: "arraybuffer", rfc822Attachments: true });
  const html = parsed.html || "";
  const plainText = parsed.text || (html ? htmlToSafePlainText(html) : "");
  const extracted = extractHtmlEvidence(html, plainText);
  return {
    ...extracted,
    attachments: parsed.attachments.slice(0, 20).map((attachment, index) => ({
      filename: attachment.filename?.trim() || `attachment-${index + 1}`,
      contentType: attachment.mimeType?.split(";", 1)[0]?.trim().toLowerCase() || "application/octet-stream",
      byteSize: byteSize(attachment.content),
    })),
  };
}
