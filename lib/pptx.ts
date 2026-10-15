// Minimal, dependency-free .pptx reader for Cloudflare Workers: a .pptx is a zip
// of XML, inflated with the platform's DecompressionStream. Deterministic, no AI.

export class PptxError extends Error {}

export const MAX_ZIP_ENTRIES = 2000;
export const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number };

const decoder = new TextDecoder("utf-8");

function listEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) throw new PptxError("Not a zip archive.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > MAX_ZIP_ENTRIES) throw new PptxError("The presentation has too many parts.");
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new PptxError("Damaged zip directory.");
    const flags = view.getUint16(at + 8, true);
    if (flags & 1) throw new PptxError("The presentation is encrypted.");
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    entries.push({
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new PptxError("The presentation is too large when unpacked.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) { out.set(chunk, position); position += chunk.length; }
  return out;
}

/** Reads the named zip entries as text; the unpacked size is bounded while streaming, not trusted from the header. */
export async function readZipTexts(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, string>();
  let budget = MAX_TOTAL_BYTES;
  for (const entry of listEntries(bytes)) {
    if (!wanted(entry.name)) continue;
    if (entry.size > MAX_ENTRY_BYTES) throw new PptxError("The presentation is too large when unpacked.");
    if (view.getUint32(entry.offset, true) !== 0x04034b50) throw new PptxError("Damaged zip entry.");
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const raw = bytes.subarray(start, start + entry.compressedSize);
    const data = entry.method === 0 ? raw : entry.method === 8 ? await inflate(raw, Math.min(MAX_ENTRY_BYTES, budget)) : null;
    if (!data) throw new PptxError("Unsupported zip compression.");
    budget -= data.length;
    if (budget < 0) throw new PptxError("The presentation is too large when unpacked.");
    out.set(entry.name, decoder.decode(data));
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? match;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    try { return String.fromCodePoint(point); } catch { return match; }
  });
}

function attr(tag: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

function paragraphText(xml: string): string {
  let text = "";
  for (const match of xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:t\s*\/>|<a:br\b[^>]*\/?>|<a:tab\b[^>]*\/?>/g)) {
    if (match[0].startsWith("<a:br")) text += "\n";
    else if (match[0].startsWith("<a:tab")) text += " ";
    else text += decodeXml(match[1] ?? "");
  }
  return text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

type Shape = { kind: string | null; lines: string[] };

/** Paragraphs per shape: titles become headings, bulleted or indented paragraphs become list items. */
function shapes(xml: string): Shape[] {
  const out: Shape[] = [];
  for (const match of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    const shape = match[0];
    const placeholder = /<p:ph\b[^>]*>/.exec(shape)?.[0];
    const kind = placeholder ? (attr(placeholder, "type") ?? "body") : null;
    const lines: string[] = [];
    for (const paragraph of shape.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)) {
      const text = paragraphText(paragraph[0]);
      if (!text) continue;
      const properties = /<a:pPr\b[^>]*>/.exec(paragraph[0])?.[0] ?? "";
      const level = Number(attr(properties, "lvl") ?? 0) || 0;
      const bulleted = /<a:bu(Char|AutoNum|Blip)\b/.test(paragraph[0]) || (kind === "body" && !/<a:buNone\b/.test(paragraph[0]));
      lines.push(bulleted || level > 0 ? `${"  ".repeat(level)}- ${text.replace(/\n/g, " ")}` : text);
    }
    if (lines.length) out.push({ kind, lines });
  }
  return out;
}

const NOISE = new Set(["sldNum", "ftr", "dt", "sldImg", "hdr"]);

function slideText(xml: string): { title: string | null; text: string } {
  let title: string | null = null;
  const blocks: string[] = [];
  for (const shape of shapes(xml)) {
    if (shape.kind && NOISE.has(shape.kind)) continue;
    if (shape.kind === "title" || shape.kind === "ctrTitle") {
      const heading = shape.lines.join(" ");
      title ??= heading;
      blocks.push(`### ${heading}`);
    } else blocks.push(shape.lines.join("\n"));
  }
  return { title, text: blocks.join("\n\n") };
}

function notesText(xml: string): string {
  return shapes(xml)
    .filter((shape) => shape.kind === "body")
    .map((shape) => shape.lines.map((line) => line.replace(/^\s*- /, "")).join("\n"))
    .join("\n\n");
}

function relationships(xml: string | undefined): { id: string; target: string; type: string }[] {
  if (!xml) return [];
  return [...xml.matchAll(/<Relationship\b[^>]*>/g)].map((match) => ({
    id: attr(match[0], "Id") ?? "",
    target: decodeXml(attr(match[0], "Target") ?? ""),
    type: attr(match[0], "Type") ?? "",
  }));
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

export type PptxDeck = { title: string | null; slides: { title: string | null; text: string; notes: string }[] };

export async function readPptx(bytes: Uint8Array): Promise<PptxDeck> {
  const files = await readZipTexts(bytes, (name) =>
    /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name) || /^ppt\/(slides\/)?_rels\/[^/]+\.rels$/.test(name) ||
    name === "ppt/presentation.xml" || name === "docProps/core.xml");
  const presentation = files.get("ppt/presentation.xml");
  if (!presentation) throw new PptxError("This is not a PowerPoint presentation.");

  // Slide order comes from presentation.xml, not file names.
  const rels = new Map(relationships(files.get("ppt/_rels/presentation.xml.rels")).map((rel) => [rel.id, rel.target]));
  let paths = [...presentation.matchAll(/<p:sldId\b[^>]*>/g)]
    .map((match) => rels.get(attr(match[0], "r:id") ?? ""))
    .filter((target): target is string => Boolean(target))
    .map((target) => resolvePath("ppt/presentation.xml", target));
  if (!paths.length) {
    paths = [...files.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((left, right) => Number(left.match(/\d+/g)!.pop()) - Number(right.match(/\d+/g)!.pop()));
  }

  const slides = paths.map((path) => {
    const xml = files.get(path);
    if (xml === undefined) throw new PptxError("A slide is missing from the file.");
    const { title, text } = slideText(xml);
    const slideRels = relationships(files.get(path.replace(/([^/]+)$/, "_rels/$1.rels")));
    const notesPath = slideRels.find((rel) => rel.type.endsWith("/notesSlide"));
    const notesXml = notesPath ? files.get(resolvePath(path, notesPath.target)) : undefined;
    return { title, text, notes: notesXml ? notesText(notesXml) : "" };
  });

  const core = files.get("docProps/core.xml");
  const coreTitle = core ? /<dc:title>([\s\S]*?)<\/dc:title>/.exec(core)?.[1] : undefined;
  return { title: (coreTitle ? decodeXml(coreTitle).trim() : "") || slides.find((slide) => slide.title)?.title || null, slides };
}
