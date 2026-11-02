import { splitStatements, textHash } from "./statements";

// Deterministic comparison of an incoming file against what the app already knows about the
// company. Pure and AI-free: it runs on every review. An optional AI re-read (separate,
// consented request) can only reclassify the candidate pairs found here.

export const FINDING_KINDS = ["matches", "contradicts", "overlaps", "corroborates"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const RESOLUTIONS = ["keep_both", "incoming_supersedes", "existing_supersedes", "discard_incoming"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export type ExistingKind = "statement" | "signal" | "knowledge" | "event";

export type ExistingItem = {
  /** Stable per kind: a statement id (`evidence#n`), signal id, knowledge item id or event id. */
  id: string;
  kind: ExistingKind;
  text: string;
  sourceTitle: string;
  sourceUrl: string | null;
  /** Evidence rows this item rests on; used for brief/dossier impact and for the version chain. */
  evidenceIds: string[];
  date: string | null;
};

export type Finding = {
  id: string;
  kind: FindingKind;
  incoming: { text: string; hash: string };
  existing: ExistingItem;
  rationale: string;
  score: number;
  by: "deterministic" | "ai";
};

const STOP = new Set(("the a an and or of to in on for with by at from as is are was were be been it its this that these those their our your " +
  "has have had will would can could may might also into over than then there which who whom about after before more most new").split(/\s+/));
const NEGATIONS = /\b(no|not|never|without|cannot|can't|won't|isn't|aren't|doesn't|don't|didn't|discontinu\w*|deprecat\w*|remov\w*|sunset\w*|end of life|ends?)\b/i;
const NUMBER = /\d+(?:[.,]\d+)?\s?(?:%|percent|k|m|bn|million|billion)?/gi;

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 && !STOP.has(word) && !/^\d/.test(word)));
}

function numbers(text: string): Set<string> {
  return new Set((text.match(NUMBER) ?? []).map((value) => value.toLowerCase().replace(/[\s,]/g, "")));
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function differ(left: Set<string>, right: Set<string>): boolean {
  if (!left.size || !right.size) return false;
  for (const value of left) if (right.has(value)) return false;
  return true;
}

const normalized = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const MATCH_SCORE = 0.85;
export const CORROBORATE_SCORE = 0.5;
export const OVERLAP_SCORE = 0.28;
const MAX_FINDINGS = 40;
const PER_INCOMING = 2;

export function classifyPair(incoming: string, existing: ExistingItem, incomingSourceEvidenceId?: string | null): { kind: FindingKind; score: number; rationale: string } | null {
  const a = normalized(incoming);
  const b = normalized(existing.text);
  if (!a || !b) return null;
  if (a === b) return { kind: "matches", score: 1, rationale: "The same sentence is already recorded." };
  const score = jaccard(tokens(incoming), tokens(existing.text));
  if (score < OVERLAP_SCORE) return null;
  const numberConflict = differ(numbers(incoming), numbers(existing.text));
  const polarityFlip = NEGATIONS.test(incoming) !== NEGATIONS.test(existing.text);
  if (score >= 0.4 && numberConflict) return { kind: "contradicts", score, rationale: "Same subject, but the figures or dates differ." };
  if (score >= 0.4 && polarityFlip) return { kind: "contradicts", score, rationale: "Same subject, but one statement negates, removes or ends what the other states." };
  if (score >= MATCH_SCORE) return { kind: "matches", score, rationale: "Almost word for word the same as an existing item." };
  if (score >= CORROBORATE_SCORE) {
    const sameSource = incomingSourceEvidenceId && existing.evidenceIds.includes(incomingSourceEvidenceId);
    return sameSource ? null : { kind: "corroborates", score, rationale: "Says the same thing as an existing item from a different source." };
  }
  return { kind: "overlaps", score, rationale: "Covers the same ground but adds or omits detail." };
}

/** Compares each incoming statement with the company's existing items; strongest pairs first. */
export function compareIncoming(markdown: string, existing: ExistingItem[]): Finding[] {
  const incoming = splitStatements(markdown);
  const found: Finding[] = [];
  for (const text of incoming) {
    const hash = textHash(text);
    const pairs = existing
      .map((item) => ({ item, result: classifyPair(text, item) }))
      .filter((pair): pair is { item: ExistingItem; result: NonNullable<ReturnType<typeof classifyPair>> } => pair.result !== null)
      .sort((left, right) => rank(right.result) - rank(left.result))
      .slice(0, PER_INCOMING);
    for (const { item, result } of pairs) {
      found.push({ id: `${hash}:${item.kind}:${item.id}`, kind: result.kind, incoming: { text, hash }, existing: item, rationale: result.rationale, score: Math.round(result.score * 100) / 100, by: "deterministic" });
    }
  }
  return found.sort((left, right) => kindOrder(left.kind) - kindOrder(right.kind) || right.score - left.score).slice(0, MAX_FINDINGS);
}

// Contradictions first: they need a decision.
const kindOrder = (kind: FindingKind) => (["contradicts", "overlaps", "corroborates", "matches"] as const).indexOf(kind);
const rank = (result: { kind: FindingKind; score: number }) => (result.kind === "contradicts" ? 10 : 0) + result.score;

export const NEEDS_DECISION: FindingKind = "contradicts";

export type Resolutions = Record<string, Resolution>;

/** Contradictions need an explicit choice before the file can be added; others default to keep both. */
export function unresolved(findings: Finding[], resolutions: Resolutions): Finding[] {
  return findings.filter((finding) => finding.kind === NEEDS_DECISION && !resolutions[finding.id]);
}

export type ReviewRecord = {
  comparedAt: string;
  by: "deterministic" | "ai";
  decisions: Array<{ findingId: string; kind: FindingKind; resolution: Resolution; incoming: string; existingKind: ExistingKind; existingId: string; existingText: string }>;
};

/** Validates client-supplied decisions against the findings the server derived, never trusting the client's text. */
export function buildReviewRecord(findings: Finding[], resolutions: Resolutions, now: string): ReviewRecord {
  const decisions = findings.map((finding) => ({
    findingId: finding.id, kind: finding.kind, resolution: (RESOLUTIONS as readonly string[]).includes(resolutions[finding.id]) ? resolutions[finding.id] : "keep_both" as Resolution,
    incoming: finding.incoming.text, existingKind: finding.existing.kind, existingId: finding.existing.id, existingText: finding.existing.text,
  }));
  return { comparedAt: now, by: findings.some((finding) => finding.by === "ai") ? "ai" : "deterministic", decisions };
}

/** Existing statement ids whose dismissal a decision asks for ("incoming supersedes existing"). */
export function existingToDismiss(record: ReviewRecord): Array<{ id: string; text: string }> {
  return record.decisions.filter((entry) => entry.resolution === "incoming_supersedes" && entry.existingKind === "statement").map((entry) => ({ id: entry.existingId, text: entry.existingText }));
}

/** Incoming sentences a decision asks to leave out of analysis (discarded, or superseded by what exists). */
export function incomingToDismiss(record: ReviewRecord): string[] {
  return [...new Set(record.decisions.filter((entry) => entry.resolution === "discard_incoming" || entry.resolution === "existing_supersedes").map((entry) => entry.incoming))];
}

/** The evidence an incoming version supersedes, when a decision says so about an existing item that rests on one document. */
export function supersededEvidenceId(record: ReviewRecord, existing: Map<string, ExistingItem>): string | null {
  for (const entry of record.decisions) {
    if (entry.resolution !== "incoming_supersedes") continue;
    const item = existing.get(`${entry.existingKind}:${entry.existingId}`);
    if (item?.evidenceIds.length === 1) return item.evidenceIds[0];
  }
  return null;
}

export const FINDING_LABEL: Record<FindingKind, string> = {
  matches: "Matches", contradicts: "Contradicts", overlaps: "Overlaps", corroborates: "Corroborates",
};

export const RESOLUTION_LABEL: Record<Resolution, string> = {
  keep_both: "Keep both",
  incoming_supersedes: "Incoming supersedes existing",
  existing_supersedes: "Existing supersedes incoming",
  discard_incoming: "Discard incoming",
};

export type ImpactItem = { kind: "brief" | "dossier"; id: string; title: string; version: number; date: string; cites: boolean; href: string };
