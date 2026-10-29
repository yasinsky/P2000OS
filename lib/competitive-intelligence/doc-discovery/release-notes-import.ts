import { normalizeEvidenceText } from "../content";

/** Import of captured release-notes Markdown files (frontmatter + body) and manifest-based refresh. Pure. */

export const RELEASE_NOTE_FIELDS = ["id", "vendor", "type", "product", "source_url", "published", "last_edited", "content_hash"] as const;

export interface ReleaseNoteEntry {
  fileName: string;
  id: string;
  vendor: string;
  type: string;
  product: string;
  sourceUrl: string;
  published: string;
  lastEdited: string;
  contentHash: string;
  title: string;
  body: string;
}

export type ParsedReleaseNote =
  | { ok: true; entry: ReleaseNoteEntry }
  | { ok: false; fileName: string; error: string };

/** Flat `key: value` frontmatter (quoted or bare scalars, `#` comments); nested YAML is reported as malformed. */
function parseFlatFrontmatter(block: string): { ok: true; record: Record<string, string> } | { ok: false; error: string } {
  const record: Record<string, string> = {};
  for (const [index, raw] of block.split(/\r?\n/).entries()) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    if (/^\s/.test(raw)) return { ok: false, error: `Frontmatter line ${index + 1} is nested or indented; only flat key: value pairs are supported.` };
    const colon = raw.indexOf(":");
    if (colon <= 0) return { ok: false, error: `Frontmatter line ${index + 1} is not key: value.` };
    const key = raw.slice(0, colon).trim();
    let value = raw.slice(colon + 1).trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.length > 1) {
      const end = value.lastIndexOf(quote);
      if (end <= 0) return { ok: false, error: `Frontmatter line ${index + 1} has an unterminated quote.` };
      value = value.slice(1, end);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    record[key] = value;
  }
  return { ok: true, record };
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

const asText = (value: unknown) => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
};

export function parseReleaseNoteFile(fileName: string, text: string): ParsedReleaseNote {
  const match = FRONTMATTER.exec(text.replace(/^﻿/, ""));
  if (!match) return { ok: false, fileName, error: "Missing YAML frontmatter." };
  const parsedFrontmatter = parseFlatFrontmatter(match[1]);
  if (!parsedFrontmatter.ok) return { ok: false, fileName, error: parsedFrontmatter.error };
  const data: unknown = parsedFrontmatter.record;
  const record = data as Record<string, unknown>;
  const missing = RELEASE_NOTE_FIELDS.filter((field) => !asText(record[field]));
  if (missing.length) return { ok: false, fileName, error: `Missing frontmatter fields: ${missing.join(", ")}.` };
  const sourceUrl = asText(record.source_url);
  try {
    const url = new URL(sourceUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("scheme");
  } catch { return { ok: false, fileName, error: "source_url is not an http(s) URL." }; }
  for (const field of ["published", "last_edited"] as const) {
    if (Number.isNaN(Date.parse(asText(record[field])))) return { ok: false, fileName, error: `${field} is not a date.` };
  }
  const body = normalizeEvidenceText(match[2]);
  if (!body) return { ok: false, fileName, error: "The entry has no body." };
  const heading = /^#\s+(.+)$/m.exec(match[2])?.[1]?.trim();
  return {
    ok: true,
    entry: {
      fileName, id: asText(record.id), vendor: asText(record.vendor), type: asText(record.type), product: asText(record.product),
      sourceUrl, published: asText(record.published), lastEdited: asText(record.last_edited), contentHash: asText(record.content_hash),
      title: heading || `${asText(record.product)} ${asText(record.published)}`.trim(), body,
    },
  };
}

export interface ManifestBaseline { entries: Map<string, { lastEdited: string; contentHash: string }> }

export function parseManifest(text: string): { ok: true; baseline: ManifestBaseline } | { ok: false; error: string } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { ok: false, error: "manifest.json is not valid JSON." }; }
  const list = Array.isArray(data) ? data : (data as { entries?: unknown; items?: unknown })?.entries ?? (data as { items?: unknown })?.items;
  if (!Array.isArray(list)) return { ok: false, error: "manifest.json has no entries array." };
  const entries = new Map<string, { lastEdited: string; contentHash: string }>();
  for (const item of list) {
    const row = (item ?? {}) as Record<string, unknown>;
    const id = asText(row.id);
    if (id) entries.set(id, { lastEdited: asText(row.last_edited ?? row.lastEdited), contentHash: asText(row.content_hash ?? row.contentHash) });
  }
  return { ok: true, baseline: { entries } };
}

export interface ImportPlan {
  create: ReleaseNoteEntry[];
  /** Same content_hash already stored (or repeated in this batch). */
  duplicates: ReleaseNoteEntry[];
  /** New version of an entry the manifest already knew. */
  newVersions: ReleaseNoteEntry[];
  malformed: Array<{ fileName: string; error: string }>;
  /** Dated event candidates, review-first; nothing is written as an event here. */
  eventHints: Array<{ date: string; description: string; sourceUrl: string; entryId: string }>;
}

/** First import (no baseline) or refresh (baseline): only new or changed entries are collected. */
export function planReleaseNoteImport(
  files: Array<{ fileName: string; text: string }>,
  options: { existingHashes: ReadonlySet<string>; baseline?: ManifestBaseline },
): ImportPlan {
  const plan: ImportPlan = { create: [], duplicates: [], newVersions: [], malformed: [], eventHints: [] };
  const seen = new Set(options.existingHashes);
  for (const file of files) {
    const parsed = parseReleaseNoteFile(file.fileName, file.text);
    if (!parsed.ok) { plan.malformed.push({ fileName: parsed.fileName, error: parsed.error }); continue; }
    const entry = parsed.entry;
    if (seen.has(entry.contentHash)) { plan.duplicates.push(entry); continue; }
    const known = options.baseline?.entries.get(entry.id);
    if (known && known.contentHash === entry.contentHash && known.lastEdited === entry.lastEdited) { plan.duplicates.push(entry); continue; }
    seen.add(entry.contentHash);
    (known ? plan.newVersions : plan.create).push(entry);
    plan.eventHints.push({ date: entry.published.slice(0, 10), description: entry.title.slice(0, 140), sourceUrl: entry.sourceUrl, entryId: entry.id });
  }
  return plan;
}
