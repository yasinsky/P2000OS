import PostalMime from "postal-mime";
import { htmlToSafePlainText } from "../../supabase/functions/_shared/mime-parser";
import { extractLinksFromHtml } from "../../supabase/functions/_shared/link-evidence";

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
  // Capped at 30: bounds AI-facing input size for analysis.ts. The
  // uncapped extraction (every link, used for ei_email_link_evidence) lives
  // in extractLinksFromHtml.
  const links = extractLinksFromHtml(html, plainText).slice(0, 30);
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
  return { links, images: [...images.values()].slice(0, 30) };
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
