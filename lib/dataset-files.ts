// Shared, dependency-free parts of the Dataset "files" pipeline: a file becomes
// Markdown + Source + Metadata, then a person confirms company and labels.

export const FILE_TYPES = ["eml", "pdf"] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_SOURCE_HTML_CHARS = 150_000;

export function fileTypeOf(name: string): FileType | null {
  const extension = name.split(".").pop()?.toLowerCase();
  return extension === "eml" || extension === "pdf" ? extension : null;
}

export type FileDraft = {
  name: string;
  type: FileType;
  date: string;
  pages: number;
  title: string;
  markdown: string;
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
};

export type CompanyCandidate = { id: string; name: string; websiteUrl: string | null };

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
  if (senderDomain) {
    const byDomain = companies.filter((company) => {
      const host = hostOf(company.websiteUrl);
      return host !== null && (senderDomain === host || senderDomain.endsWith(`.${host}`));
    });
    if (byDomain.length === 1) return { companyId: byDomain[0].id, confidence: 0.92 };
  }
  const scored = companies
    .map((company) => {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(company.name)}($|[^\\p{L}\\p{N}])`, "iu");
      const inHeading = pattern.test(`${input.fileName} ${input.subject}`);
      const bodyHits = (input.text.slice(0, 6000).match(new RegExp(pattern.source, "giu")) ?? []).length;
      return { company, score: (inHeading ? 10 : 0) + Math.min(bodyHits, 5) };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);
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

export function pdfMarkdown(title: string, pages: string[]): string {
  const body = pages
    .map((page, index) => {
      const text = page.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
      return text ? (pages.length > 1 ? `## Page ${index + 1}\n\n${text}` : text) : "";
    })
    .filter(Boolean)
    .join("\n\n");
  return `# ${title}\n\n${body || "_No extractable text. This PDF may be scanned images._"}`;
}

/** Document a record shown in the Files table. */
export type DatasetFileRow = {
  id: string;
  name: string;
  type: "eml" | "pdf" | "web";
  companyId: string;
  companyName: string;
  status: "Converted" | "Processing" | "Failed";
  labels: string[];
  date: string | null;
  needsAttention: boolean;
  /** Set when an older file in the list says the same thing; the newer one is the suggested dismissal. */
  duplicateOf?: DuplicateMatch | null;
};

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
