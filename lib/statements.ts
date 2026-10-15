import { classifyEvidenceText } from "./competitive-intelligence/content";

// Statements are excerpts of captured evidence, split deterministically. They
// are derived on read and never stored, so they cannot drift from the evidence.
// Themes come from the existing keyword taxonomy; sentiment is intentionally
// absent until there is a labelled set to check a model against.

export type Statement = {
  /** `${evidenceId}#${index}`: stable for an unchanged evidence version. */
  id: string;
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

export function splitStatements(content: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawLine of content.split(/\n+/)) {
    const line = rawLine.replace(/^[\s>*•\-–]+/, "").replace(/\*\*/g, "").trim();
    if (!line || rawLine.trim().startsWith("#") || METADATA_LINE.test(rawLine.trim().replace(/^[\s>*•-]+/, ""))) continue;
    for (const piece of line.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“(])/u)) {
      const text = piece.trim();
      const words = text.split(/\s+/).length;
      if (text.length < MIN_STATEMENT_CHARS || text.length > MAX_STATEMENT_CHARS || words < 6) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
      if (out.length >= MAX_STATEMENTS_PER_SOURCE) return out;
    }
  }
  return out;
}

export function deriveStatements(sources: StatementSource[]): Statement[] {
  return sources.flatMap((source) =>
    splitStatements(source.content).map((text, index) => ({
      id: `${source.id}#${index}`,
      evidenceId: source.id,
      companyId: source.companyId,
      companyName: source.companyName,
      sourceTitle: source.title,
      text,
      themes: classifyEvidenceText(text).map((item) => item.slug),
    })),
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
