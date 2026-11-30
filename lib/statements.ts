import { classifyEvidenceText } from "./competitive-intelligence/content";

// Statements are excerpts of captured evidence, split deterministically. They
// are derived on read and never stored, so they cannot drift from the evidence.
// Themes come from the existing keyword taxonomy; sentiment is intentionally
// absent until there is a labelled set to check a model against.

export type Statement = {
  /** `${evidenceId}#${index}`: stable for an unchanged evidence version. */
  id: string;
  /** `${evidenceId}#${hash of the text}`: survives re-splitting, so labels stick to the sentence itself. */
  key: string;
  evidenceId: string;
  companyId: string;
  companyName: string;
  sourceTitle: string;
  text: string;
  themes: string[];
};

export type StatementSource = { id: string; companyId: string; companyName: string; title: string; content: string };

export const MIN_STATEMENT_CHARS = 40;
export const MAX_STATEMENT_CHARS = 400;
export const MAX_STATEMENTS_PER_SOURCE = 60;

const METADATA_LINE = /^(\*\*)?(from|to|cc|date|sent|subject|reply-to)(:\*\*|:)/i;

const BOILERPLATE = /\b(view (this )?(email )?(in|as) (a |your )?(web ?page|browser)|unsubscribe|click here|privacy policy|all rights reserved|manage (your )?(email )?preferences|forward(ed)? to a friend|if you can't see this|there are no suggestions because)\b/i;
// Page furniture that reads like a sentence: contents lines, breadcrumbs, cut-off teasers.
const PAGE_FURNITURE = /\.{4,}|^[^.!?]{0,80}\s>\s|(?:\.{3}|…)$/;
const BULLET = /^[\s]*(?:[-*•–]|>|\d+[.)])\s+/;

// Emails and PDFs wrap lines mid-sentence, so lines are first joined into
// paragraphs (bullets and quotes stay separate), then split into sentences.
function paragraphs(content: string): string[] {
  const units: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) units.push(current.trim());
    current = "";
  };
  for (const rawLine of content.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) { flush(); continue; }
    if (trimmed.startsWith("#") || METADATA_LINE.test(trimmed.replace(/^[\s>*•-]+/, ""))) { flush(); continue; }
    if (BULLET.test(rawLine)) flush();
    const text = trimmed.replace(BULLET, "").replace(/\*\*/g, "");
    current = current ? `${current} ${text}` : text;
  }
  flush();
  return units;
}

// Converted PDFs and decks can leave a page marker ("Page 1", "Slide 3") glued to the first sentence.
const LEADING_PAGE_MARKER = /^(?:page|slide)\s*\d+(?:\s*(?:of|\/)\s*\d+)?\s*[:\-–.]?\s*(?=\S)/i;

export function splitStatements(content: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const unit of paragraphs(content)) {
    // Search reports pack several dated items into one sentence joined by semicolons: split those too.
    const sentences = unit.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“(])/u).flatMap((sentence) => (
      sentence.length > MAX_STATEMENT_CHARS ? sentence.split(/;\s+(?:and\s+)?/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)) : [sentence]
    ));
    for (const piece of sentences) {
      const text = piece.trim().replace(LEADING_PAGE_MARKER, "");
      const words = text.split(/\s+/).length;
      if (text.length < MIN_STATEMENT_CHARS || text.length > MAX_STATEMENT_CHARS || words < 6) continue;
      if (/^\p{Ll}/u.test(text) || BOILERPLATE.test(text) || PAGE_FURNITURE.test(text)) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
      if (out.length >= MAX_STATEMENTS_PER_SOURCE) return out;
    }
  }
  return out;
}

// FNV-1a: tiny, synchronous and stable; a label key only has to be collision-resistant per evidence item.
export function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text.toLowerCase().replace(/\s+/g, " ").trim()) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function deriveStatements(sources: StatementSource[]): Statement[] {
  // Site navigation repeats on every captured page: keep a company's sentence once.
  const seen = new Set<string>();
  return sources.flatMap((source) =>
    splitStatements(source.content).map((text, index) => ({
      id: `${source.id}#${index}`,
      key: `${source.id}#${textHash(text)}`,
      evidenceId: source.id,
      companyId: source.companyId,
      companyName: source.companyName,
      sourceTitle: source.title,
      text,
      themes: classifyEvidenceText(text).map((item) => item.slug),
    })).filter((statement) => {
      const key = `${statement.companyId}|${statement.text.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

export function evidenceIdOf(statementId: string): string | null {
  const at = statementId.lastIndexOf("#");
  return at > 0 ? statementId.slice(0, at) : null;
}

/** Leaves out statements a person dismissed or deleted. */
export function withoutDismissed(statements: Statement[], dismissed: ReadonlySet<string>): Statement[] {
  return dismissed.size ? statements.filter((statement) => !dismissed.has(statement.id)) : statements;
}
