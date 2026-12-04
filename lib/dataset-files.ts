import { carriesOwnDomain, proseOf } from "./competitive-intelligence/company-identity";
// Shared, dependency-free parts of the Dataset "files" pipeline: a file becomes
// Markdown + Source + Metadata, then a person confirms company and labels.

export const FILE_TYPES = ["eml", "pdf", "pptx", "md"] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_SOURCE_HTML_CHARS = 150_000;

export function fileTypeOf(name: string): FileType | null {
  const extension = name.split(".").pop()?.toLowerCase();
  return (FILE_TYPES as readonly string[]).includes(extension ?? "") ? (extension as FileType) : null;
}

export type FileDraft = {
  name: string;
  type: FileType;
  date: string;
  pages: number;
  title: string;
  markdown: string;
  /** False when conversion retained the document but found no extractable body text. */
  textReady?: boolean;
  /** Sanitized HTML of the original (emails only); shown in a sandboxed frame. */
  sourceHtml: string | null;
  sender: string | null;
  companyId: string | null;
  /** 0 when no company could be inferred; the person must choose. */
  confidence: number;
  labels: string[];
  /** Set for drafts that came from a captured email, so confirming reuses the stable evidence id. */
  emailId?: string;
  /** Set when the draft looks like a file that is already in the dataset. */
  duplicate?: DuplicateMatch | null;
  /** Editable descriptors confirmed with the file; empty strings when unknown. */
  fields?: DraftFields;
  /** Set for release-notes entries (frontmatter id, vendor, ...): confirming keeps the release-notes evidence behaviour. */
  release?: ReleaseDraft | null;
  /** Pointer to the stored original (R2), when a bucket is bound. */
  asset?: { key: string; size: number; contentType: string; name: string } | null;
};

export type DraftFields = { documentType: string; product: string; sourceUrl: string };

export type ReleaseDraft = {
  entryId: string; vendor: string; type: string; product: string; sourceUrl: string; published: string; lastEdited: string; contentHash: string;
  /** new: first time stored; new_version: the manifest knew this entry and it changed. */
  status: "new" | "new_version";
};

export type CompanyCandidate = {
  id: string; name: string; websiteUrl: string | null;
  /** Other names the company is known by; a file that names one is about the company. */
  aliases?: string[];
  /** Other domains it owns; a sender on one is the company's own sender. */
  ownedDomains?: string[];
  /** Other organisations share the name: a file is matched to it by name only when it also carries one of the company's domains. */
  nameShared?: boolean;
};

/** The candidate shape for matching a file or email to a company, with the company's other names and domains. */
export function companyCandidateOf(company: { id: string; name: string; websiteUrl: string | null; aliases?: readonly string[]; legalEntities?: readonly string[]; ownedDomains?: readonly string[]; nameShared?: boolean }): CompanyCandidate {
  return {
    id: company.id, name: company.name, websiteUrl: company.websiteUrl,
    aliases: [...(company.aliases ?? []), ...(company.legalEntities ?? [])], ownedDomains: [...(company.ownedDomains ?? [])],
    ...(company.nameShared ? { nameShared: true } : {}),
  };
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministic company guess. A sender on the company's own domain is strong
 * evidence; a name mentioned in the subject or file name is weaker; a name
 * mentioned only in the body is weakest. Ties and no match return null, so the
 * confirm step asks the person instead of guessing.
 */
export function guessCompany(
  companies: CompanyCandidate[],
  input: { senderEmail?: string | null; fileName: string; subject: string; text: string },
): { companyId: string | null; confidence: number } {
  const senderDomain = input.senderEmail?.includes("@") ? input.senderEmail.split("@").pop()!.toLowerCase() : null;
  const bySender = senderDomain ? companies.filter((company) => {
    const hosts = [hostOf(company.websiteUrl), ...(company.ownedDomains ?? []).map((domain) => hostOf(`https://${domain}`))].filter((host): host is string => host !== null);
    return hosts.some((host) => senderDomain === host || senderDomain.endsWith(`.${host}`));
  }) : [];
  const scored = companies
    .map((company) => {
      // The company's name and the other names it is known by: a file that says "CtrlPrint" is about Vicosight.
      const patterns = [company.name, ...(company.aliases ?? [])].filter((name) => name.trim().length >= 2)
        .map((name) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name.trim())}($|[^\\p{L}\\p{N}])`, "iu"));
      const inHeading = patterns.some((pattern) => pattern.test(`${input.fileName} ${input.subject}`));
      const prose = proseOf(input.text.slice(0, 6000));
      const bodyHits = patterns.reduce((sum, pattern) => sum + (prose.match(new RegExp(pattern.source, "giu")) ?? []).length, 0);
      const score = (inHeading ? 10 : 0) + Math.min(bodyHits, 5);
      // A name other organisations also use is not enough: without one of the company's own domains in the file, it is left for a person.
      if (company.nameShared && !carriesOwnDomain({ name: company.name, websiteUrl: company.websiteUrl, ownedDomains: company.ownedDomains }, `${input.fileName}\n${input.subject}\n${input.text.slice(0, 20_000)}`)) return { company, score: 0, inHeading };
      return { company, score, inHeading };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);
  if (bySender.length === 1) {
    const sender = bySender[0]!;
    // A sender on a company's own domain is usually that company's file. When the subject or file name names another company and not the sender's,
    // it is a forward: a person at the company passing on what someone else sent. The sender then says who forwarded it, not who it is about.
    const named = scored.filter((entry) => entry.inHeading && entry.company.id !== sender.id);
    const senderNamed = scored.some((entry) => entry.company.id === sender.id && entry.inHeading);
    if (!senderNamed && named.length === 1) return { companyId: named[0]!.company.id, confidence: 0.75 };
    if (!senderNamed && named.length > 1) return { companyId: null, confidence: 0 };
    return { companyId: sender.id, confidence: 0.92 };
  }
  if (!scored.length) return { companyId: null, confidence: 0 };
  if (scored.length > 1 && scored[0].score === scored[1].score) return { companyId: null, confidence: 0 };
  return { companyId: scored[0].company.id, confidence: scored[0].score >= 10 ? 0.75 : 0.5 };
}

export const SUGGESTED_LABELS = [
  "Pricing", "Product", "Campaign", "Finance", "Positioning", "Partnerships", "Sales", "Security", "Regulation",
] as const;

const labelRules: [string, RegExp][] = [
  ["Pricing", /\b(pric\w*|cost|tier|subscription)\b/i],
  ["Product", /\b(product|roadmap|feature|release)\b/i],
  ["Campaign", /\b(campaign|newsletter|launch|webinar)\b/i],
  ["Finance", /\b(investor|revenue|annual report|earnings)\b/i],
  ["Positioning", /\b(position\w*|analyst|differentiat\w*)\b/i],
  ["Partnerships", /\bpartner\w*\b/i],
  ["Sales", /\b(sales|enablement)\b/i],
  ["Security", /\b(security|soc 2|iso 27001|compliance)\b/i],
  ["Regulation", /\b(regulat\w*|directive|csrd|esef|ifrs)\b/i],
];

export function suggestLabels(text: string): string[] {
  return labelRules.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
}

export function emailMarkdown(input: { subject: string; from: string | null; to: string | null; date: string | null; body: string }): string {
  const meta = [
    input.from ? `**From:** ${input.from}` : null,
    input.to ? `**To:** ${input.to}` : null,
    input.date ? `**Date:** ${input.date}` : null,
  ].filter(Boolean);
  return [`# ${input.subject || "(no subject)"}`, meta.join("  \n"), input.body.trim()].filter(Boolean).join("\n\n");
}

// A page number on its own ("12", "Page 3", "3 of 20") or glued to the next text ("Page 1Putting…").
const PAGE_MARKER = /^page\s*\d+(\s*(of|\/)\s*\d+)?\s*/i;
const BARE_PAGE_MARKER = /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i;
const EDGE_LINES = 2;
const MAX_FURNITURE_LINE = 120;

function pageLines(page: string): string[] {
  return page.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
}

const shape = (line: string) => line.toLowerCase().replace(/\d+/g, "#");
const exact = (line: string) => line.toLowerCase();

/** Words shared by the same edge of at least half the pages (and at least two). */
function sharedEdgeWords(edges: string[][], fromEnd: boolean): number {
  const need = Math.max(2, Math.ceil(edges.length / 2));
  let best = 0;
  for (const candidate of edges) {
    const norm = fromEnd ? shape : exact;
    const words = fromEnd ? [...candidate].reverse() : candidate;
    for (let length = words.length; length >= 3 && length > best; length--) {
      const prefix = words.slice(0, length).map(norm).join(" ");
      if (prefix.length < 15) break;
      const support = edges.filter((other) => {
        const otherWords = fromEnd ? [...other].reverse() : other;
        return otherWords.length >= length && otherWords.slice(0, length).map(norm).join(" ") === prefix;
      }).length;
      if (support >= need) { best = length; break; }
    }
  }
  return best;
}

/**
 * Removes what repeats on every page and is not content: page-number markers,
 * running headers and footers (whole lines, or glued onto the first/last line).
 */
export function stripPageFurniture(pages: string[]): string[] {
  const lines = pages.map(pageLines).map((list) => {
    if (list.length) list[0] = list[0].replace(PAGE_MARKER, "");
    return list.filter((line) => line && !BARE_PAGE_MARKER.test(line));
  });
  const populated = lines.filter((list) => list.length).length;
  if (populated >= 2) {
    const need = Math.max(2, Math.ceil(populated / 2));
    const counts = new Map<string, number>();
    for (const list of lines) {
      const edge = new Set([...list.slice(0, EDGE_LINES), ...list.slice(-EDGE_LINES)].map(shape));
      for (const key of edge) if (key.length <= MAX_FURNITURE_LINE) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const repeated = new Set([...counts].filter(([, count]) => count >= need).map(([key]) => key));
    lines.forEach((list, index) => {
      lines[index] = list.filter((line, position) => !(repeated.has(shape(line)) && (position < EDGE_LINES || position >= list.length - EDGE_LINES)));
    });
    // Headers glued to the first line of body text, and footers to the last.
    for (const fromEnd of [false, true]) {
      const edges = lines.map((list) => (list.length > 1 ? list[fromEnd ? list.length - 1 : 0].split(" ") : []));
      const shared = sharedEdgeWords(edges.filter((words) => words.length), fromEnd);
      if (!shared) continue;
      const key = (words: string[]) => (fromEnd ? [...words].reverse() : words).slice(0, shared).map(fromEnd ? shape : exact).join(" ");
      const reference = edges.filter((words) => words.length >= shared).map(key);
      const wanted = reference.sort((a, b) => reference.filter((x) => x === b).length - reference.filter((x) => x === a).length)[0];
      lines.forEach((list, index) => {
        const words = edges[index];
        if (words.length < shared || key(words) !== wanted) return;
        const rest = fromEnd ? words.slice(0, words.length - shared) : words.slice(shared);
        const position = fromEnd ? list.length - 1 : 0;
        if (rest.length) list[position] = rest.join(" ");
      });
    }
  }
  return lines.map((list) => list.join("\n"));
}

export function pdfMarkdown(title: string, pages: string[]): string {
  const cleaned = stripPageFurniture(pages);
  const body = cleaned
    .map((page, index) => {
      const text = page.replace(/\n{3,}/g, "\n\n").trim();
      return text ? (pages.length > 1 ? `## Page ${index + 1}\n\n${text}` : text) : "";
    })
    .filter(Boolean)
    .join("\n\n");
  return `# ${title}\n\n${body || "_No extractable text. This PDF may be scanned images._"}`;
}

export function pptxMarkdown(title: string, slides: { text: string; notes: string }[]): string {
  const body = slides
    .map((slide, index) => {
      const parts = [`## Slide ${index + 1}`, slide.text.trim() || "_No text on this slide._"];
      if (slide.notes.trim()) parts.push(`**Speaker notes**\n\n${slide.notes.trim()}`);
      return parts.join("\n\n");
    })
    .join("\n\n");
  return `# ${title}\n\n${body || "_This presentation has no slides._"}`;
}

/** Document a record shown in the Files table. */
export type DatasetFileRow = {
  id: string;
  name: string;
  type: FileType | "web";
  companyId: string;
  companyName: string;
  status: "Source stored" | "Text ready" | "Looks like an error page" | "Has proposals" | "Unresolved" | "Processing" | "Failed";
  originalName?: string;
  labels: string[];
  date: string | null;
  needsAttention: boolean;
  /** Set when an older file in the list says the same thing; the newer one is the suggested dismissal. */
  duplicateOf?: DuplicateMatch | null;
};

export function filePreparationStatus(processing: string | null, hasText: boolean, errorPage = false): DatasetFileRow["status"] {
  if (processing === "failed") return "Failed";
  if (processing === "unresolved") return "Unresolved";
  if (processing === "running" || processing === "pending") return "Processing";
  if (processing === "pending_review") return "Has proposals";
  if (errorPage && hasText) return "Looks like an error page";
  return hasText ? "Text ready" : "Source stored";
}

// Duplicate detection and titles for the review queue. Pure so both the import
// route and the Files list use the same rules.

const REPLY_PREFIX = /^\s*((fwd?|re|aw|wg)\s*:\s*)+/i;

export function normalizeTitle(title: string): string {
  return title.replace(REPLY_PREFIX, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The message body only: the generated "# subject / From / To / Date" header is dropped so forwards of one message match. */
export function contentKey(markdown: string): string {
  const body = markdown
    .replace(/^#[^\n]*\n+/, "")
    .replace(/^(\*\*(From|To|Date):\*\*[^\n]*\n?)+/gim, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return body.slice(0, 4000);
}

export type DuplicateKey = { id: string; title: string; companyId: string | null; sender: string | null; date: string | null; key: string };
export type DuplicateMatch = { id: string; title: string; kind: "exact" | "near" };

const MIN_KEY_CHARS = 60;

/**
 * Exact: the same message body. Near: same normalised subject, sender and date.
 * Both require the same company, or no company yet on the candidate.
 */
export function findDuplicate(candidate: Omit<DuplicateKey, "id">, existing: DuplicateKey[]): DuplicateMatch | null {
  const title = normalizeTitle(candidate.title);
  let near: DuplicateMatch | null = null;
  for (const item of existing) {
    if (candidate.companyId && item.companyId && candidate.companyId !== item.companyId) continue;
    if (candidate.key.length >= MIN_KEY_CHARS && item.key === candidate.key) return { id: item.id, title: item.title, kind: "exact" };
    if (!near && title && normalizeTitle(item.title) === title && candidate.sender && item.sender === candidate.sender && candidate.date && item.date === candidate.date) {
      near = { id: item.id, title: item.title, kind: "near" };
    }
  }
  return near;
}

export const MAX_TITLE_WORDS = 4;

/** At most four plain words; empty when nothing usable remains. */
export function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/["'“”‘’`*#_]/g, "").replace(/[.,;:!?]+$/g, "").trim().split(/\s+/).filter(Boolean).slice(0, MAX_TITLE_WORDS).join(" ");
}

/** Names that carry no information about the content. */
export function isGenericName(name: string): boolean {
  return /^(captured-email|forwarded email|untitled|\(no subject\)|fwd?:?)(\.eml)?$/i.test(name.trim());
}

/** For a list of live files, the newer file of each duplicate pair, keyed by its id. */
export function markDuplicates(keysNewestFirst: DuplicateKey[]): Map<string, DuplicateMatch> {
  const marked = new Map<string, DuplicateMatch>();
  const older: DuplicateKey[] = [];
  for (const item of [...keysNewestFirst].reverse()) {
    const match = findDuplicate(item, older);
    if (match) marked.set(item.id, match);
    else older.push(item);
  }
  return marked;
}
