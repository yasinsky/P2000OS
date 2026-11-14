import { extractText, getDocumentProxy } from "unpdf";
import { extractHtmlDocument } from "../competitive-intelligence/content";
import { normalizePublicUrl } from "../competitive-intelligence/validation";
import { MAX_FILE_BYTES, fileTypeOf } from "../dataset-files";
import { PersonaError } from "./knowledge";
import { redactCv } from "./redact";
import type { PersonaSource } from "./types";
import { EVIDENCE_TYPES, type EvidenceType, type WizardDraft, type WizardSourceRef } from "./wizard";

// Server only: turns an upload, pasted text or a public link into a stored source document.

/** Enough for a long annual report's narrative; the rest of a longer document is not stored. */
export const MAX_SOURCE_CHARS = 400_000;
const FETCH_TIMEOUT_MS = 20_000;

type Upload = { name: string; size: number; lastModified?: number; arrayBuffer(): Promise<ArrayBuffer> };
export type Converted = { title: string; text: string; fileName: string | null; fileType: string | null; bytes: ArrayBuffer | null; sourceUrl?: string };

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (value: string) => value.replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, entity: string) => {
  if (entity[0] !== "#") return XML_ENTITIES[entity] ?? match;
  const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
  return Number.isFinite(code) ? String.fromCodePoint(code) : match;
});

async function docxText(bytes: ArrayBuffer): Promise<string> {
  const { readZipTexts } = await import("../pptx");
  let xml: string | undefined;
  try {
    xml = (await readZipTexts(new Uint8Array(bytes), (name) => name === "word/document.xml")).get("word/document.xml");
  } catch {
    throw new PersonaError("This Word file could not be read. Save it as PDF and upload that.");
  }
  if (!xml) throw new PersonaError("This Word file has no readable text. Save it as PDF and upload that.");
  return xml.split(/<\/w:p>/).map((paragraph) =>
    decodeXml(paragraph.replace(/<w:tab\b[^>]*\/>/g, "\t").replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<[^>]+>/g, (_match, run?: string) => run ?? "")),
  ).map((line) => line.trim()).filter(Boolean).join("\n\n");
}

async function pdfText(bytes: ArrayBuffer): Promise<string> {
  const { stripPageFurniture } = await import("../dataset-files");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
  return stripPageFurniture(Array.isArray(text) ? text : [text]).map((page) => page.trim()).filter(Boolean).join("\n\n");
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Untitled document";

export async function convertUpload(file: Upload): Promise<Converted> {
  if (file.size > MAX_FILE_BYTES) throw new PersonaError("File is larger than 8 MB.", 413);
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const bytes = await file.arrayBuffer();
  let text: string;
  if (extension === "pdf") text = await pdfText(bytes).catch(() => { throw new PersonaError(`${file.name}: this PDF could not be read.`); });
  else if (extension === "docx") text = await docxText(bytes);
  else if (extension === "txt" || extension === "md") text = new TextDecoder().decode(bytes).replace(/^---\n[\s\S]*?\n---\n/, "");
  else if (fileTypeOf(file.name)) {
    const { convertFile } = await import("../dataset-files-convert");
    text = (await convertFile(file, [])).markdown;
  } else throw new PersonaError(extension === "doc" ? "Older .doc files are not supported. Save as .docx or PDF." : "Upload a .pdf, .docx, .md, .txt, .pptx or .eml file.");
  if (!text.trim()) throw new PersonaError(`${file.name}: no readable text. A scanned PDF needs text recognition first.`);
  return { title: baseName(file.name), text, fileName: file.name, fileType: extension, bytes };
}

export async function fetchLink(input: string, fetcher: typeof fetch = fetch): Promise<Converted> {
  let url: string;
  try { url = normalizePublicUrl(input).toString(); } catch (error) { throw new PersonaError(error instanceof Error ? error.message : "Enter a valid public link."); }
  let response: Response;
  try {
    response = await fetcher(url, { redirect: "follow", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "text/html,application/pdf;q=0.9,text/plain;q=0.8" } });
  } catch {
    throw new PersonaError("That link did not respond. Download the document and upload the file instead.", 502);
  }
  if (!response.ok) throw new PersonaError(`That link answered ${response.status}. Download the document and upload the file instead.`, 502);
  // A redirect must not lead somewhere the first check would have refused.
  try { normalizePublicUrl(response.url || url); } catch { throw new PersonaError("That link redirects to a destination that is not allowed."); }
  if (Number(response.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) throw new PersonaError("The linked document is larger than 8 MB. Download and upload the part you need.", 413);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_FILE_BYTES) throw new PersonaError("The linked document is larger than 8 MB. Download and upload the part you need.", 413);
  const type = response.headers.get("content-type") ?? "";
  const name = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? new URL(url).hostname);
  if (type.includes("pdf") || /\.pdf$/i.test(name)) {
    const text = await pdfText(bytes).catch(() => "");
    if (!text.trim()) throw new PersonaError("The linked PDF has no readable text.");
    return { title: baseName(name), text, fileName: name, fileType: "pdf", bytes, sourceUrl: url };
  }
  const document = extractHtmlDocument(new TextDecoder().decode(bytes));
  if (!document.text?.trim()) throw new PersonaError("That page has no readable text. Download the document and upload the file instead.");
  return { title: document.title.replace(/\s+/g, " ").trim().slice(0, 200) || baseName(name), text: document.text, fileName: null, fileType: null, bytes: null, sourceUrl: url };
}

/** A first guess from the file name and opening text; the person confirms or corrects it. */
export function guessEvidenceType(title: string, text: string): EvidenceType {
  const name = title.toLowerCase(); const opening = text.slice(0, 3000).toLowerCase();
  if (/\b(cv|resume|résumé|lebenslauf|profile|linkedin)\b/.test(name)) return "cv";
  if (/\b(jd|job|vacancy|stellen|posting|role description)\b/.test(name)) return "job_description";
  if (/\b(annual|report|10-?k|20-?f|geschäftsbericht|jaarverslag|årsredovisning|integrated|sustainability|esg|ir)\b/.test(name)) return "company_report";
  if (/\b(interview|transcript|call|notes|win|loss|meeting)\b/.test(name)) return "interview_notes";
  if (/\bpersona\b/.test(name)) return "persona_doc";
  if (/\b(annual report|shareholders|consolidated financial statements|supervisory board|forward-looking statements)\b/.test(opening) || text.length > 120_000) return "company_report";
  if (/\b(responsibilities|requirements|qualifications|what you('| wi)ll do|we are looking for|apply now|your profile)\b/.test(opening)) return "job_description";
  if (/\b(interviewer|q:|transcript|speaker \d)\b/.test(opening)) return "interview_notes";
  if (/\b(work experience|experience|education|skills|curriculum vitae)\b/.test(opening)) return "cv";
  return "interview_notes";
}

export type BuiltSource = { source: PersonaSource; ref: WizardSourceRef; keepOriginal: boolean };

/** Applies redaction and size limits, and shapes the stored document and its reference in the draft. */
export function buildSource(
  draft: Pick<WizardDraft, "id" | "frame">, converted: Converted, evidenceType: EvidenceType, id: string, now: string,
): BuiltSource {
  const cv = evidenceType === "cv";
  const redacted = cv ? redactCv(converted.text) : { text: converted.text, count: 0 };
  const content = redacted.text.trim().slice(0, MAX_SOURCE_CHARS);
  // A CV's title is usually the candidate's name; never keep it.
  const title = (cv ? `${draft.frame.title} · profile ${id.slice(-6)}` : converted.title).slice(0, 300);
  const fileName = cv ? null : converted.fileName;
  const source: PersonaSource = {
    id, title, sourceFile: fileName ?? (converted.sourceUrl ? new URL(converted.sourceUrl).hostname : "Pasted text"), sourceType: evidenceType,
    relatedPersonas: [], region: draft.frame.region || "needs_classification", marketVertical: draft.frame.vertical || "needs_classification",
    confidence: "medium", content, processedAt: now, wizardDraftId: draft.id, fileName: fileName ?? undefined,
    redactions: redacted.count, originalKey: null, ...(converted.sourceUrl && !cv ? { sourceUrl: converted.sourceUrl } : {}),
  };
  const ref: WizardSourceRef = {
    id, title, fileName, evidenceType, region: draft.frame.region, vertical: draft.frame.vertical,
    chars: content.length, redactions: redacted.count, addedAt: now,
  };
  // Originals of CVs are never kept: only the redacted text exists after upload.
  return { source, ref, keepOriginal: !cv && Boolean(converted.bytes) };
}

export const evidenceLabel = (type: string) => (EVIDENCE_TYPES as Record<string, { label: string }>)[type]?.label ?? type.replaceAll("_", " ");
