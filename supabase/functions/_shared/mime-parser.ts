import PostalMime from "postal-mime";
import type { Attachment as PostalAttachment } from "postal-mime";
import { sanitizeFilename } from "./forwarded-parser.ts";

export const ATTACHMENT_LIMITS = {
  perFileBytes: 25 * 1024 * 1024,
  totalBytes: 50 * 1024 * 1024,
} as const;

export const ALLOWED_ATTACHMENT_CONTENT_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain",
]);

export const ATTACHMENT_REJECTION_REASON = "ATTACHMENT_TYPE_NOT_ALLOWED";

export type MimeFailureCode =
  | "MIME_PARSE_FAILED"
  | "ATTACHMENT_LIMIT_EXCEEDED"
  | "UNSUPPORTED_ENCODING";

export class MimeProcessingError extends Error {
  constructor(
    readonly code: MimeFailureCode,
    readonly safeMessage: string,
    options?: ErrorOptions,
  ) {
    super(safeMessage, options);
    this.name = "MimeProcessingError";
  }
}

export type ParsedMimeAttachment = {
  filename: string;
  declaredContentType: string;
  detectedContentType: string;
  byteSize: number;
  checksum: string;
  bytes: Uint8Array;
};

export type RejectedMimeAttachment = {
  filename: string;
  declaredContentType: string;
  detectedContentType: string;
  byteSize: number;
  reason: typeof ATTACHMENT_REJECTION_REASON;
};

export type ParsedMimeMessage = {
  plainText: string;
  attachments: ParsedMimeAttachment[];
  rejectedAttachments: RejectedMimeAttachment[];
};

type MimeLimits = {
  perFileBytes: number;
  totalBytes: number;
  maxHeadersBytes: number;
  maxNestingDepth: number;
};

const DEFAULT_MIME_LIMITS: MimeLimits = {
  ...ATTACHMENT_LIMITS,
  maxHeadersBytes: 256 * 1024,
  maxNestingDepth: 32,
};

const SUPPORTED_TRANSFER_ENCODINGS = new Set([
  "7bit",
  "8bit",
  "binary",
  "base64",
  "quoted-printable",
]);

function asBytes(content: PostalAttachment["content"]): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  return new TextEncoder().encode(content);
}

function safeDeclaredContentType(value: string | undefined) {
  const normalized = value?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(normalized)
    ? normalized
    : "application/octet-stream";
}

export function detectContentType(bytes: Uint8Array): string {
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") {
    return "application/pdf";
  }
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6) {
    const prefix = new TextDecoder().decode(bytes.subarray(0, 6));
    if (prefix === "GIF87a" || prefix === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12
    && new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF"
    && new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2])) {
    return "application/zip";
  }
  // Plain text is sampled and decoded strictly. A shebang is deliberately not
  // treated as plain text because script-bearing attachments are out of policy.
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) {
    return "text/x-script";
  }
  if (isProbablyPlainText(bytes)) return "text/plain";
  return "application/octet-stream";
}

const TEXT_SNIFF_BYTES = 64 * 1024;

export function isProbablyPlainText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  const sample = bytes.subarray(0, Math.min(bytes.length, TEXT_SNIFF_BYTES));
  if (sample.includes(0)) return false;

  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(sample);
  } catch {
    return false;
  }
  if (!decoded.length) return false;

  let printable = 0;
  for (const character of decoded) {
    const codePoint = character.codePointAt(0)!;
    if (
      character === "\n"
      || character === "\r"
      || character === "\t"
      || (codePoint >= 0x20 && codePoint !== 0x7f)
    ) {
      printable += 1;
    }
  }
  return printable / Array.from(decoded).length >= 0.9;
}

export function isAllowedAttachmentType(
  detectedContentType: string,
  bytes: Uint8Array,
): boolean {
  if (!ALLOWED_ATTACHMENT_CONTENT_TYPES.has(detectedContentType)) return false;
  return detectedContentType !== "text/plain" || isProbablyPlainText(bytes);
}

export async function sha256Bytes(bytes: Uint8Array) {
  const source = bytes.slice().buffer as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", source);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sourceText(raw: string | Uint8Array) {
  return typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: false }).decode(raw);
}

function decodeHtmlEntities(value: string) {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return value.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] !== "#") return named[entity.toLowerCase()] ?? match;
    const numeric = entity[1].toLowerCase() === "x"
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 0x10ffff || (numeric >= 0xd800 && numeric <= 0xdfff)) {
      return "�";
    }
    return String.fromCodePoint(numeric);
  });
}

export function htmlToSafePlainText(html: string) {
  return decodeHtmlEntities(html
    .replace(/\r?\n/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:p|div|table|tr|td|th|section|article|header|footer|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n* ")
    .replace(/<hr\b[^>]*>/gi, "\n-------------\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/^\s+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function validateMimeEnvelope(raw: string | Uint8Array) {
  const source = sourceText(raw);
  const headerEnd = source.search(/\r?\n\r?\n/);
  if (headerEnd < 0) {
    throw new MimeProcessingError("MIME_PARSE_FAILED", "The preserved message does not contain a complete MIME header block.");
  }

  for (const match of source.matchAll(/^content-transfer-encoding\s*:\s*([^\s;]+)/gim)) {
    const encoding = match[1].trim().toLowerCase();
    if (!SUPPORTED_TRANSFER_ENCODINGS.has(encoding)) {
      throw new MimeProcessingError("UNSUPPORTED_ENCODING", "The message uses an unsupported content-transfer encoding.");
    }
  }

  const topLevelHeaders = source.slice(0, headerEnd);
  const multipart = topLevelHeaders.match(/^content-type\s*:\s*multipart\/[^;\r\n]+;[\s\S]*?boundary\s*=\s*(?:"([^"]+)"|([^;\s\r\n]+))/im);
  const boundary = multipart?.[1] ?? multipart?.[2];
  if (boundary && !source.includes(`--${boundary}--`)) {
    throw new MimeProcessingError("MIME_PARSE_FAILED", "The preserved multipart message is truncated or malformed.");
  }
}

export async function parseMimeMessage(
  raw: string | Uint8Array,
  limitOverrides: Partial<MimeLimits> = {},
): Promise<ParsedMimeMessage> {
  const limits = { ...DEFAULT_MIME_LIMITS, ...limitOverrides };
  validateMimeEnvelope(raw);

  let parsed;
  try {
    parsed = await PostalMime.parse(raw, {
      attachmentEncoding: "arraybuffer",
      maxHeadersSize: limits.maxHeadersBytes,
      maxNestingDepth: limits.maxNestingDepth,
      rfc822Attachments: true,
    });
  } catch (error) {
    throw new MimeProcessingError(
      "MIME_PARSE_FAILED",
      "The preserved message could not be decoded as MIME.",
      { cause: error },
    );
  }

  const attachments: ParsedMimeAttachment[] = [];
  const rejectedAttachments: RejectedMimeAttachment[] = [];
  let totalBytes = 0;
  for (const [index, attachment] of parsed.attachments.entries()) {
    const bytes = asBytes(attachment.content);
    const filename = sanitizeFilename(attachment.filename ?? `attachment-${index + 1}`);
    const declaredContentType = safeDeclaredContentType(attachment.mimeType);
    const detectedContentType = detectContentType(bytes);
    if (!isAllowedAttachmentType(detectedContentType, bytes)) {
      // Office/OOXML remains deliberately unsupported: accepting ZIP containers
      // safely needs macro and embedded-object inspection. This is a type
      // allowlist, not malware/antivirus scanning within an allowed file type.
      rejectedAttachments.push({
        filename,
        declaredContentType,
        detectedContentType,
        byteSize: bytes.byteLength,
        reason: ATTACHMENT_REJECTION_REASON,
      });
      continue;
    }
    totalBytes += bytes.byteLength;
    if (bytes.byteLength > limits.perFileBytes || totalBytes > limits.totalBytes) {
      throw new MimeProcessingError(
        "ATTACHMENT_LIMIT_EXCEEDED",
        "Attachment preservation exceeded the 25 MiB per-file or 50 MiB per-email limit.",
      );
    }
    attachments.push({
      filename,
      declaredContentType,
      detectedContentType,
      byteSize: bytes.byteLength,
      checksum: await sha256Bytes(bytes),
      bytes,
    });
  }

  // Prefer a decoded text/plain part. For HTML-only messages, the local
  // non-rendering fallback removes markup/active content. Raw HTML is omitted.
  return {
    plainText: parsed.text?.replace(/\r\n?/g, "\n").trim()
      || (parsed.html ? htmlToSafePlainText(parsed.html) : ""),
    attachments,
    rejectedAttachments,
  };
}
