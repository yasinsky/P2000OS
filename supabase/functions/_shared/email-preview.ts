import sanitizeHtml from "sanitize-html";
import { DomUtils, parseDocument } from "htmlparser2";

export const SAFE_EMAIL_PREVIEW_GENERATION_VERSION = "safe-preview-v1";
export const SAFE_EMAIL_PREVIEW_WIDTH = 1200;
export const SAFE_EMAIL_PREVIEW_HEIGHT = 1600;
export const SAFE_EMAIL_PREVIEW_HTML_LIMIT_BYTES = 2 * 1024 * 1024;
export const SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES = 8 * 1024 * 1024;
export const SAFE_EMAIL_PREVIEW_SIGNED_URL_TTL_SECONDS = 60;

export const SAFE_EMAIL_PREVIEW_ALLOWED_TAGS = [
  "p", "br", "div", "span", "strong", "em", "b", "i", "u", "s",
  "blockquote", "pre", "code", "ul", "ol", "li", "h1", "h2", "h3",
  "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
] as const;

const SAFE_TAGS = new Set<string>(SAFE_EMAIL_PREVIEW_ALLOWED_TAGS);
const SAFE_DIRECTION_VALUES = new Set(["ltr", "rtl", "auto"]);
const SAFE_TABLE_SPAN = /^(?:[1-9]|[1-9][0-9]|100)$/;
const URI_ATTRIBUTES = new Set([
  "href", "src", "srcset", "poster", "background", "ping", "action",
  "formaction", "xlink:href",
]);

export const SAFE_EMAIL_PREVIEW_STYLESHEET = `
* { box-sizing: border-box; }
html { color-scheme: light; background: #f3f6f7; }
body { width: 1200px; min-height: 1600px; margin: 0; padding: 72px; color: #17272c; background: #f3f6f7; font-family: Arial, Helvetica, sans-serif; font-size: 24px; line-height: 1.5; overflow: hidden; }
body > div { min-height: 1456px; padding: 52px 58px; border: 1px solid #cad6d9; background: #ffffff; }
body > div > div:first-child { margin-bottom: 38px; padding-bottom: 28px; border-bottom: 2px solid #d8e1e3; }
body > div > div:first-child strong { display: block; color: #174f61; font-size: 28px; }
body > div > div:first-child p { margin: 6px 0 0; color: #596b70; font-size: 19px; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { padding: 8px 0; vertical-align: top; border: 0; text-align: left; overflow-wrap: anywhere; }
th { width: 130px; padding-right: 22px; color: #66777c; font-size: 18px; text-transform: uppercase; letter-spacing: 0.06em; }
td { color: #17272c; font-weight: 600; }
body > div > div:nth-child(3) { margin-top: 38px; padding-top: 34px; border-top: 1px solid #d8e1e3; overflow-wrap: anywhere; }
p { margin: 0 0 18px; }
blockquote { margin: 20px 0; padding: 4px 0 4px 24px; border-left: 5px solid #b6cbd1; color: #42575d; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
ul, ol { padding-left: 38px; }
`.trim();

export type EmailPreviewSource = {
  sourceChecksum: string;
  senderName: string | null;
  senderAddress: string | null;
  subject: string | null;
  sentAt: string | null;
  bodyText: string | null;
};

export type GeneratedEmailPreview = {
  generationVersion: string;
  sourceContentChecksum: string;
  html: string;
  htmlBytes: Uint8Array;
  htmlChecksum: string;
  stylesheetHash: string;
};

export class PreviewPolicyError extends Error {
  constructor(
    readonly code:
      | "PREVIEW_SANITIZATION_FAILED"
      | "PREVIEW_SANITIZER_POLICY_VIOLATION"
      | "PREVIEW_HTML_LIMIT_EXCEEDED"
      | "PREVIEW_PNG_INVALID"
      | "PREVIEW_PNG_LIMIT_EXCEEDED",
    readonly safeMessage: string,
    options?: ErrorOptions,
  ) {
    super(safeMessage, options);
    this.name = "PreviewPolicyError";
  }
}

function utf8(value: string) {
  return new TextEncoder().encode(value);
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function sha256Digest(bytes: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));
}

export async function sha256Hex(bytes: Uint8Array) {
  return bytesToHex(await sha256Digest(bytes));
}

export async function sha256Base64(bytes: Uint8Array) {
  return bytesToBase64(await sha256Digest(bytes));
}

function framedField(name: string, value: string | null) {
  if (value === null) return [name, null, 0] as const;
  return [name, value, utf8(value).byteLength] as const;
}

export function serializeEmailPreviewSource(source: EmailPreviewSource) {
  const framed = [
    framedField("generation_version", SAFE_EMAIL_PREVIEW_GENERATION_VERSION),
    framedField("source_checksum", source.sourceChecksum),
    framedField("sender_name", source.senderName),
    framedField("sender_address", source.senderAddress),
    framedField("subject", source.subject),
    framedField("sent_at", source.sentAt),
    framedField("body_text", source.bodyText),
  ];
  return utf8(`${JSON.stringify(framed)}\n`);
}

export async function computeEmailPreviewSourceChecksum(source: EmailPreviewSource) {
  return sha256Hex(serializeEmailPreviewSource(source));
}

export function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function plainTextBodyFragment(bodyText: string | null) {
  const normalized = (bodyText ?? "").replace(/\r\n?/g, "\n");
  if (!normalized) return "<p></p>";
  return normalized
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br />")}</p>`)
    .join("\n");
}

export function sanitizeEmailBodyFragment(fragment: string) {
  try {
    const directionAttribute = { name: "dir", values: ["ltr", "rtl", "auto"] };
    const allowedAttributes = Object.fromEntries(
      SAFE_EMAIL_PREVIEW_ALLOWED_TAGS.map((tag) => [tag, [directionAttribute]]),
    );
    allowedAttributes.th = [
      directionAttribute,
      { name: "colspan", values: Array.from({ length: 100 }, (_, index) => String(index + 1)) },
      { name: "rowspan", values: Array.from({ length: 100 }, (_, index) => String(index + 1)) },
    ];
    allowedAttributes.td = [...allowedAttributes.th];
    const sanitized = sanitizeHtml(fragment, {
      allowedTags: [...SAFE_EMAIL_PREVIEW_ALLOWED_TAGS],
      allowedAttributes,
      allowedSchemes: [],
      allowedSchemesByTag: {},
      allowedSchemesAppliedToAttributes: [...URI_ATTRIBUTES],
      allowProtocolRelative: false,
      disallowedTagsMode: "discard",
      enforceHtmlBoundary: false,
      nonTextTags: [
        "script", "style", "textarea", "option", "noscript", "template",
        "iframe", "frame", "frameset", "object", "embed", "portal", "svg", "math",
      ],
      transformTags: {
        "*": (tagName, attributes) => {
          const retained: Record<string, string> = {};
          if (attributes.dir && SAFE_DIRECTION_VALUES.has(attributes.dir.toLowerCase())) {
            retained.dir = attributes.dir.toLowerCase();
          }
          if (tagName === "td" || tagName === "th") {
            if (attributes.colspan && SAFE_TABLE_SPAN.test(attributes.colspan)) retained.colspan = attributes.colspan;
            if (attributes.rowspan && SAFE_TABLE_SPAN.test(attributes.rowspan)) retained.rowspan = attributes.rowspan;
          }
          return { tagName, attribs: retained };
        },
      },
      parseStyleAttributes: false,
      nestingLimit: 64,
    }).replace(/\r\n?/g, "\n");
    assertSafeEmailFragment(sanitized);
    return sanitized;
  } catch (error) {
    if (error instanceof PreviewPolicyError) throw error;
    throw new PreviewPolicyError(
      "PREVIEW_SANITIZATION_FAILED",
      "The preview body could not be sanitized.",
      { cause: error },
    );
  }
}

function assertAllowedEmailAttribute(name: string, value: string, tagName: string) {
  const normalizedName = name.toLowerCase();
  if (normalizedName === "dir" && SAFE_DIRECTION_VALUES.has(value.toLowerCase())) return;
  if (
    (tagName === "td" || tagName === "th")
    && (normalizedName === "colspan" || normalizedName === "rowspan")
    && SAFE_TABLE_SPAN.test(value)
  ) return;
  throw new PreviewPolicyError(
    "PREVIEW_SANITIZER_POLICY_VIOLATION",
    "The sanitized preview contained a forbidden attribute.",
  );
}

export function assertSafeEmailFragment(fragment: string) {
  const document = parseDocument(fragment, { lowerCaseAttributeNames: true, lowerCaseTags: true });
  const elements = DomUtils.findAll(() => true, document.children);
  for (const element of elements) {
    const tagName = element.name.toLowerCase();
    if (!SAFE_TAGS.has(tagName)) {
      throw new PreviewPolicyError(
        "PREVIEW_SANITIZER_POLICY_VIOLATION",
        "The sanitized preview contained a forbidden element.",
      );
    }
    for (const [name, value] of Object.entries(element.attribs)) {
      const normalizedName = name.toLowerCase();
      if (
        URI_ATTRIBUTES.has(normalizedName)
        || normalizedName === "style"
        || normalizedName === "class"
        || normalizedName === "id"
        || normalizedName.startsWith("on")
        || normalizedName.startsWith("data-")
        || normalizedName.startsWith("aria-")
        || normalizedName.includes(":")
      ) {
        throw new PreviewPolicyError(
          "PREVIEW_SANITIZER_POLICY_VIOLATION",
          "The sanitized preview contained a forbidden attribute.",
        );
      }
      assertAllowedEmailAttribute(normalizedName, value, tagName);
    }
  }
}

function renderCanonicalField(value: string | null) {
  return escapeHtml(value?.trim() || "Not available");
}

export async function buildSafeEmailPreview(source: EmailPreviewSource): Promise<GeneratedEmailPreview> {
  const body = sanitizeEmailBodyFragment(`<div>${plainTextBodyFragment(source.bodyText)}</div>`);
  const stylesheetHash = await sha256Base64(utf8(SAFE_EMAIL_PREVIEW_STYLESHEET));
  const csp = [
    "default-src 'none'", "script-src 'none'", "img-src 'none'", "media-src 'none'",
    "font-src 'none'", "connect-src 'none'", "object-src 'none'", "frame-src 'none'",
    "form-action 'none'", "base-uri 'none'", `style-src 'sha256-${stylesheetHash}'`,
  ].join("; ");
  const sender = [source.senderName?.trim(), source.senderAddress?.trim()]
    .filter(Boolean)
    .join(source.senderName?.trim() && source.senderAddress?.trim() ? " <" : "");
  const senderDisplay = source.senderName?.trim() && source.senderAddress?.trim()
    ? `${sender}>`
    : sender;
  const html = [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">`,
    '<meta name="referrer" content="no-referrer">',
    "<title>Sanitized email preview</title>",
    `<style>${SAFE_EMAIL_PREVIEW_STYLESHEET}</style>`,
    "</head>",
    "<body>",
    "<div>",
    "<div><strong>Sanitized preview</strong><p>Remote content is blocked. This fixed-size record may crop long content.</p></div>",
    "<table><tbody>",
    `<tr><th>From</th><td>${renderCanonicalField(senderDisplay || null)}</td></tr>`,
    `<tr><th>Sent</th><td>${renderCanonicalField(source.sentAt)}</td></tr>`,
    `<tr><th>Subject</th><td>${renderCanonicalField(source.subject)}</td></tr>`,
    "</tbody></table>",
    body,
    "</div>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
  assertSafeEmailDocument(html, stylesheetHash);
  const htmlBytes = utf8(html);
  if (htmlBytes.byteLength > SAFE_EMAIL_PREVIEW_HTML_LIMIT_BYTES) {
    throw new PreviewPolicyError(
      "PREVIEW_HTML_LIMIT_EXCEEDED",
      "The sanitized HTML preview exceeded the 2 MiB limit.",
    );
  }
  return {
    generationVersion: SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
    sourceContentChecksum: await computeEmailPreviewSourceChecksum(source),
    html,
    htmlBytes,
    htmlChecksum: await sha256Hex(htmlBytes),
    stylesheetHash,
  };
}

export function assertSafeEmailDocument(html: string, expectedStylesheetHash?: string) {
  const document = parseDocument(html, { lowerCaseAttributeNames: true, lowerCaseTags: true });
  const elements = DomUtils.findAll(() => true, document.children);
  const allowedShellTags = new Set(["html", "head", "meta", "title", "style", "body", ...SAFE_TAGS]);
  const styles = elements.filter((element) => element.name === "style");
  if (styles.length !== 1 || DomUtils.textContent(styles[0]) !== SAFE_EMAIL_PREVIEW_STYLESHEET) {
    throw new PreviewPolicyError(
      "PREVIEW_SANITIZER_POLICY_VIOLATION",
      "The preview document stylesheet did not match the application policy.",
    );
  }
  for (const element of elements) {
    const tagName = element.name.toLowerCase();
    if (!allowedShellTags.has(tagName)) {
      throw new PreviewPolicyError(
        "PREVIEW_SANITIZER_POLICY_VIOLATION",
        "The preview document contained a forbidden element.",
      );
    }
    if (tagName === "meta") continue;
    if (tagName === "html" || tagName === "head" || tagName === "title" || tagName === "style" || tagName === "body") {
      if (Object.keys(element.attribs).length !== 0) {
        throw new PreviewPolicyError(
          "PREVIEW_SANITIZER_POLICY_VIOLATION",
          "The preview document shell contained an unexpected attribute.",
        );
      }
      continue;
    }
    for (const [name, value] of Object.entries(element.attribs)) {
      assertAllowedEmailAttribute(name, value, tagName);
    }
  }
  const metas = elements.filter((element) => element.name === "meta");
  if (metas.length !== 3) {
    throw new PreviewPolicyError(
      "PREVIEW_SANITIZER_POLICY_VIOLATION",
      "The preview document contained unexpected metadata.",
    );
  }
  const charsetMeta = metas.find((element) => element.attribs.charset?.toLowerCase() === "utf-8");
  const referrerMeta = metas.find((element) => element.attribs.name?.toLowerCase() === "referrer");
  const cspMeta = metas.find((element) => element.attribs["http-equiv"]?.toLowerCase() === "content-security-policy");
  const csp = cspMeta?.attribs.content ?? "";
  const required = [
    "default-src 'none'", "script-src 'none'", "img-src 'none'", "media-src 'none'",
    "font-src 'none'", "connect-src 'none'", "object-src 'none'", "frame-src 'none'",
    "form-action 'none'", "base-uri 'none'",
  ];
  const exactMetaShapes = charsetMeta && Object.keys(charsetMeta.attribs).length === 1
    && referrerMeta?.attribs.content === "no-referrer" && Object.keys(referrerMeta.attribs).length === 2
    && cspMeta && Object.keys(cspMeta.attribs).length === 2;
  if (!exactMetaShapes || !required.every((directive) => csp.includes(directive))) {
    throw new PreviewPolicyError(
      "PREVIEW_SANITIZER_POLICY_VIOLATION",
      "The preview document CSP was missing a required restriction.",
    );
  }
  if (expectedStylesheetHash && !csp.includes(`style-src 'sha256-${expectedStylesheetHash}'`)) {
    throw new PreviewPolicyError(
      "PREVIEW_SANITIZER_POLICY_VIOLATION",
      "The preview document CSP stylesheet hash did not match.",
    );
  }
}

export function validateEmailPreviewPng(bytes: Uint8Array) {
  if (bytes.byteLength > SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES) {
    throw new PreviewPolicyError(
      "PREVIEW_PNG_LIMIT_EXCEEDED",
      "The rendered PNG exceeded the 8 MiB limit.",
    );
  }
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const validSignature = bytes.byteLength >= 24 && signature.every((byte, index) => bytes[index] === byte);
  const chunkType = validSignature ? new TextDecoder().decode(bytes.subarray(12, 16)) : "";
  const view = validSignature ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const ihdrLength = view?.getUint32(8, false) ?? 0;
  const width = view?.getUint32(16, false) ?? 0;
  const height = view?.getUint32(20, false) ?? 0;
  if (!validSignature || ihdrLength !== 13 || chunkType !== "IHDR" || width !== SAFE_EMAIL_PREVIEW_WIDTH || height !== SAFE_EMAIL_PREVIEW_HEIGHT) {
    throw new PreviewPolicyError(
      "PREVIEW_PNG_INVALID",
      "The renderer response was not an exact 1200 by 1600 PNG.",
    );
  }
  return { width, height, byteSize: bytes.byteLength };
}

export function createEmailPreviewArtifactPath(input: {
  userId: string;
  emailId: string;
  sourceContentChecksum: string;
  artifactType: "sanitized_html" | "record_png";
  artifactChecksum: string;
}) {
  const filename = input.artifactType === "sanitized_html"
    ? `sanitized-${input.artifactChecksum}.html`
    : `record-${input.artifactChecksum}.png`;
  return `${input.userId}/${input.emailId}/${SAFE_EMAIL_PREVIEW_GENERATION_VERSION}/${input.sourceContentChecksum}/${filename}`;
}

export function createRawEmailPreviewPath(input: { userId: string; ingestionId: string; checksum: string }) {
  return `${input.userId}/raw/${input.ingestionId}/record-${input.checksum}.png`;
}

export type RenderEmailPreviewPngResult =
  | { ok: true; bytes: Uint8Array; checksum: string; rendererVersion: string }
  | {
      ok: false;
      code:
        | "PREVIEW_RENDERER_UNAVAILABLE"
        | "PREVIEW_RENDERER_REJECTED"
        | "PREVIEW_RENDERER_TIMEOUT"
        | "PREVIEW_PNG_INVALID"
        | "PREVIEW_PNG_LIMIT_EXCEEDED";
      message: string;
      transient: boolean;
    };

async function readBoundedRendererBody(response: Response) {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES) {
        await reader.cancel();
        throw new PreviewPolicyError(
          "PREVIEW_PNG_LIMIT_EXCEEDED",
          "The rendered PNG exceeded the 8 MiB limit.",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Shared client for the isolated preview-renderer Worker (a fixed-size HTML-to-PNG
// service, never AI-invoked). Used by both the Phase 4 derived preview and the
// pre-parse "as received" screenshot so there is exactly one renderer contract.
export async function renderEmailPreviewPng(
  htmlBytes: Uint8Array,
  htmlChecksum: string,
  environment: { get(name: string): string | undefined },
): Promise<RenderEmailPreviewPngResult> {
  const rendererUrl = environment.get("EMAIL_PREVIEW_RENDERER_URL");
  const rendererSecret = environment.get("EI_PREVIEW_RENDERER_SECRET");
  if (!rendererUrl || !rendererSecret || !/^https:\/\//.test(rendererUrl)) {
    return {
      ok: false,
      code: "PREVIEW_RENDERER_UNAVAILABLE",
      message: "The isolated preview renderer is not configured.",
      transient: true,
    };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(rendererUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "x-renderer-secret": rendererSecret,
        "x-generation-version": SAFE_EMAIL_PREVIEW_GENERATION_VERSION,
        "x-html-sha256": htmlChecksum,
        "x-preview-width": String(SAFE_EMAIL_PREVIEW_WIDTH),
        "x-preview-height": String(SAFE_EMAIL_PREVIEW_HEIGHT),
      },
      body: htmlBytes.slice().buffer,
      redirect: "error",
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = controller.signal.aborted;
    return {
      ok: false,
      code: timedOut ? "PREVIEW_RENDERER_TIMEOUT" : "PREVIEW_RENDERER_UNAVAILABLE",
      message: timedOut ? "The isolated preview renderer timed out." : "The isolated preview renderer could not be reached.",
      transient: true,
    };
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    return {
      ok: false,
      code: "PREVIEW_RENDERER_REJECTED",
      message: "The isolated preview renderer rejected the generation request.",
      transient: response.status === 408 || response.status === 429 || response.status >= 500,
    };
  }
  if (response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "image/png") {
    return { ok: false, code: "PREVIEW_PNG_INVALID", message: "The renderer did not return PNG content.", transient: false };
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > SAFE_EMAIL_PREVIEW_PNG_LIMIT_BYTES) {
    return { ok: false, code: "PREVIEW_PNG_LIMIT_EXCEEDED", message: "The rendered PNG exceeded the 8 MiB limit.", transient: false };
  }
  const bytes = await readBoundedRendererBody(response);
  try {
    validateEmailPreviewPng(bytes);
  } catch (error) {
    if (error instanceof PreviewPolicyError) {
      return { ok: false, code: error.code as "PREVIEW_PNG_INVALID" | "PREVIEW_PNG_LIMIT_EXCEEDED", message: error.safeMessage, transient: false };
    }
    return { ok: false, code: "PREVIEW_PNG_INVALID", message: "The rendered PNG could not be validated.", transient: false };
  }
  const rendererVersion = response.headers.get("x-renderer-version")?.trim() ?? "";
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(rendererVersion)) {
    return { ok: false, code: "PREVIEW_PNG_INVALID", message: "The renderer version metadata was invalid.", transient: false };
  }
  return { ok: true, bytes, checksum: await sha256Hex(bytes), rendererVersion };
}
