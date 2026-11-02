import PostalMime from "postal-mime";
import sanitizeHtml from "sanitize-html";
import { extractText, getDocumentProxy } from "unpdf";
import { extractHtmlDocument } from "./competitive-intelligence/content";
import {
  MAX_FILE_BYTES, MAX_SOURCE_HTML_CHARS, emailMarkdown, fileTypeOf, guessCompany, pdfMarkdown, pptxMarkdown, stripPageFurniture, suggestLabels,
  type CompanyCandidate, type FileDraft,
} from "./dataset-files";
import { PptxError, readPptx } from "./pptx";
import { RELEASE_NOTE_FIELDS, parseReleaseNoteFile } from "./competitive-intelligence/doc-discovery/release-notes-import";
import { parseForwardedEmail } from "../supabase/functions/_shared/forwarded-parser";

export class FileConvertError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "h1", "h2", "span", "center", "font"],
    allowedAttributes: { a: ["href"], img: ["src", "alt", "width", "height"], font: ["color", "size"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["http", "https"] },
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }) },
  }).slice(0, MAX_SOURCE_HTML_CHARS);
}

function participant(value: { name?: string; address?: string } | undefined): string | null {
  if (!value?.address) return null;
  return value.name ? `${value.name} <${value.address}>` : value.address;
}

async function convertEml(bytes: ArrayBuffer, name: string, companies: CompanyCandidate[]): Promise<FileDraft> {
  const email = await PostalMime.parse(bytes);
  const text = email.text?.trim() || (email.html ? extractHtmlDocument(email.html).text : "");
  if (!text && !email.html) throw new FileConvertError("This email has no readable body.");
  // A forwarded email's real sender sits in the body; read it deterministically.
  const forwarded = parseForwardedEmail(text);
  const originalSender = forwarded.original.sender.value;
  const senderEmail = originalSender?.emailNormalized ?? email.from?.address?.toLowerCase() ?? null;
  const subject = (forwarded.original.subject.value ?? email.subject ?? "").trim() || name.replace(/\.[^.]+$/, "");
  const body = forwarded.original.bodyText.value?.trim() || text;
  const sentAt = forwarded.original.sentAt.value ?? email.date ?? null;
  const date = (sentAt ? new Date(sentAt) : new Date());
  const isoDate = Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
  const senderLabel = originalSender
    ? (originalSender.displayName ? `${originalSender.displayName} <${originalSender.emailRaw}>` : originalSender.emailRaw)
    : participant(email.from);
  const guess = guessCompany(companies, { senderEmail, fileName: name, subject, text: body });
  return {
    name,
    type: "eml",
    date: isoDate,
    pages: 1,
    title: subject,
    markdown: emailMarkdown({ subject, from: senderLabel, to: participant(email.to?.[0]), date: isoDate, body }),
    sourceHtml: email.html ? sanitizeEmailHtml(email.html) : null,
    sender: senderEmail,
    companyId: guess.companyId,
    confidence: guess.confidence,
    labels: suggestLabels(`${subject}\n${body}`),
  };
}

async function convertPdf(bytes: ArrayBuffer, name: string, companies: CompanyCandidate[], modifiedAt: number): Promise<FileDraft> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  const title = name.replace(/\.[^.]+$/, "");
  const markdown = pdfMarkdown(title, pages);
  const guess = guessCompany(companies, { fileName: name, subject: title, text: pages.join("\n") });
  return {
    name,
    type: "pdf",
    textReady: stripPageFurniture(pages).some((page) => Boolean(page.trim())),
    date: new Date(modifiedAt || Date.now()).toISOString().slice(0, 10),
    pages: pdf.numPages,
    title,
    markdown,
    sourceHtml: null,
    sender: null,
    companyId: guess.companyId,
    confidence: guess.confidence,
    labels: suggestLabels(`${title}\n${pages.join("\n")}`),
  };
}

async function convertPptx(bytes: ArrayBuffer, name: string, companies: CompanyCandidate[], modifiedAt: number): Promise<FileDraft> {
  const deck = await readPptx(new Uint8Array(bytes));
  const title = deck.title || name.replace(/\.[^.]+$/, "");
  const allText = deck.slides.map((slide) => `${slide.text}\n${slide.notes}`).join("\n");
  const guess = guessCompany(companies, { fileName: name, subject: title, text: allText });
  return {
    name,
    type: "pptx",
    textReady: Boolean(allText.trim()),
    date: new Date(modifiedAt || Date.now()).toISOString().slice(0, 10),
    pages: deck.slides.length,
    title,
    markdown: pptxMarkdown(title, deck.slides),
    sourceHtml: null,
    sender: null,
    companyId: guess.companyId,
    confidence: guess.confidence,
    labels: suggestLabels(`${title}\n${allText}`),
  };
}

// A frontmatter block that uses release-notes keys is a release-notes entry: read it strictly so a
// broken entry is reported to the person instead of being stored as plain Markdown.
function convertReleaseNote(text: string, name: string, companies: CompanyCandidate[]): FileDraft | null {
  const block = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (!block || !/^(vendor|content_hash|source_url|last_edited)\s*:/m.test(block)) return null;
  const parsed = parseReleaseNoteFile(name, text);
  if (!parsed.ok) throw new FileConvertError(`${name}: ${parsed.error} Release-notes entries need ${RELEASE_NOTE_FIELDS.join(", ")}.`, 422);
  const { entry } = parsed;
  const host = (() => { try { return new URL(entry.sourceUrl).hostname; } catch { return null; } })();
  const guess = guessCompany(companies, { senderEmail: host ? `release-notes@${host}` : null, fileName: name, subject: `${entry.vendor} ${entry.title}`, text: entry.body });
  return {
    name, type: "md", textReady: true, date: entry.published.slice(0, 10), pages: 1, title: entry.title, markdown: entry.body,
    sourceHtml: null, sender: null, companyId: guess.companyId, confidence: guess.confidence,
    labels: [...new Set(["Product", ...suggestLabels(`${entry.title}\n${entry.body}`)])],
    fields: { documentType: entry.type, product: entry.product, sourceUrl: entry.sourceUrl },
    release: { entryId: entry.id, vendor: entry.vendor, type: entry.type, product: entry.product, sourceUrl: entry.sourceUrl, published: entry.published, lastEdited: entry.lastEdited, contentHash: entry.contentHash, status: "new" },
  };
}

function convertMarkdown(bytes: ArrayBuffer, name: string, companies: CompanyCandidate[], modifiedAt: number): FileDraft {
  const decoded = new TextDecoder().decode(bytes);
  const release = convertReleaseNote(decoded, name, companies);
  if (release) return release;
  const markdown = decoded.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  if (!markdown) throw new FileConvertError("This Markdown file is empty.");
  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || name.replace(/\.[^.]+$/, "");
  const guess = guessCompany(companies, { senderEmail: null, fileName: name, subject: title, text: markdown });
  return {
    name,
    type: "md",
    textReady: true,
    date: new Date(modifiedAt || Date.now()).toISOString().slice(0, 10),
    pages: 1,
    title,
    markdown,
    sourceHtml: null,
    sender: null,
    companyId: guess.companyId,
    confidence: guess.confidence,
    labels: suggestLabels(`${title}\n${markdown}`),
  };
}

export async function convertFile(file: { name: string; size: number; lastModified?: number; arrayBuffer(): Promise<ArrayBuffer> }, companies: CompanyCandidate[]): Promise<FileDraft> {
  const type = fileTypeOf(file.name);
  if (!type) {
    throw new FileConvertError(/\.ppt$/i.test(file.name)
      ? "Older .ppt files are not supported. Save the deck as .pptx in PowerPoint and upload that."
      : "Only .eml, .pdf, .pptx and .md files are supported for now.");
  }
  if (file.size > MAX_FILE_BYTES) throw new FileConvertError("File is larger than 8 MB.", 413);
  const bytes = await file.arrayBuffer();
  try {
    if (type === "eml") return await convertEml(bytes, file.name, companies);
    if (type === "md") return convertMarkdown(bytes, file.name, companies, file.lastModified ?? 0);
    if (type === "pdf") return await convertPdf(bytes, file.name, companies, file.lastModified ?? 0);
    return await convertPptx(bytes, file.name, companies, file.lastModified ?? 0);
  } catch (error) {
    if (error instanceof FileConvertError) throw error;
    if (error instanceof PptxError) throw new FileConvertError(`Could not read ${file.name}. ${error.message}`, 422);
    throw new FileConvertError(`Could not read ${file.name}. The file may be damaged or password-protected.`, 422);
  }
}
