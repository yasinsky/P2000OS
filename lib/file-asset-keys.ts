// Pointer to an original upload and the rules for what a pointer may name. No runtime
// bindings here, so server modules and tests can import it freely.

export type FileAsset = { key: string; size: number; contentType: string; name: string };

const KEY_PATTERN = /^files\/[0-9a-f]{64}\.(pdf|pptx|eml)$/;
export const ASSET_CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  eml: "message/rfc822",
};

export function isAssetKey(value: unknown): value is string {
  return typeof value === "string" && KEY_PATTERN.test(value);
}

/** Validates a client-supplied asset pointer; it must name an object this app wrote. */
export function parseAsset(value: unknown): FileAsset | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!isAssetKey(raw.key)) return null;
  const size = Number(raw.size);
  const extension = raw.key.slice(raw.key.lastIndexOf(".") + 1);
  return {
    key: raw.key,
    size: Number.isFinite(size) && size > 0 ? Math.round(size) : 0,
    contentType: ASSET_CONTENT_TYPES[extension],
    name: typeof raw.name === "string" ? raw.name.slice(0, 300) : `file.${extension}`,
  };
}

/** A download name that cannot break out of the header. */
export function downloadName(name: string, fallbackExtension: string) {
  const clean = name.replace(/[\r\n"\\/]+/g, "_").trim() || `file.${fallbackExtension}`;
  return { ascii: clean.replace(/[^\x20-\x7e]/g, "_"), encoded: encodeURIComponent(clean) };
}
