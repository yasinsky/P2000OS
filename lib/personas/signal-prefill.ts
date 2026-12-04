import { lensMatches, personaTerms } from "./lens";
import type { Confidence, Persona, Topic } from "./types";

/**
 * UX-12: turn a signal that hints at a buyer into a prefilled, editable persona proposal, and suggest
 * which persona it concerns. Everything here is a starting point the person edits before saving: the
 * statement and quote come from the signal and its cited evidence (the quote is the stored exact
 * span, so the server's exact-quote check holds), the relation and confidence are mapped from the
 * claim type and score, and nothing reaches persona knowledge without the person's review.
 */

export type PrefillSignal = {
  id: string; statement: string; claimType: 1 | 2 | 3 | 4; confidence: number;
  evidence: Array<{ evidenceId: string; evidenceTitle?: string; excerpt: string }>;
  relations: Array<{ relationType: string; value: string; refId: string | null }>;
};

export type PersonaPrefill = {
  signalId: string; evidenceId: string;
  title: string; after: string; excerpt: string;
  kind: "observation" | "inference" | "conflict";
  confidence: Confidence;
  category: Topic;
  /** What was filled and what to check, in the person's words. */
  notes: string[];
};

const confidenceOf = (score: number): Confidence => (score >= 70 ? "high" : score >= 40 ? "medium" : "low");

function shortTitle(statement: string) {
  const text = statement.replace(/\s+/g, " ").trim();
  if (text.length <= 80) return text.replace(/[.\s]+$/, "");
  const cut = text.slice(0, 80);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : 80)}…`;
}

/** The citation to quote: the evidence the person came from when the signal cites it, otherwise its first citation. */
export function buildPersonaPrefill(signal: PrefillSignal, evidenceId?: string): PersonaPrefill | null {
  const citation = signal.evidence.find((item) => item.evidenceId === evidenceId && item.excerpt.trim()) ?? signal.evidence.find((item) => item.excerpt.trim());
  if (!citation) return null;
  const kind = signal.claimType === 4 ? "inference" : "observation";
  return {
    signalId: signal.id, evidenceId: citation.evidenceId,
    title: shortTitle(signal.statement), after: signal.statement.trim(), excerpt: citation.excerpt.trim(),
    kind, confidence: confidenceOf(signal.confidence), category: "challenges",
    notes: [
      "The statement and the quote come from the signal and its stored evidence. Edit them to say what this means for this buyer.",
      kind === "inference" ? "This signal is an opinion, so it is filled in as your interpretation." : "Filled in as observed in the source. Change it if it conflicts with what the persona already knows.",
      "The topic is a guess. Check it before saving.",
    ],
  };
}

export type PersonaSuggestion = { personaId: string; reason: string };

/**
 * Which persona a signal concerns: first the persona the signal is already linked to, then personas whose
 * own terms appear in the statement (at least two, strongest first). Archived personas are never suggested.
 */
export function suggestPersonas(signal: PrefillSignal, personas: Persona[], limit = 3): PersonaSuggestion[] {
  const active = personas.filter((persona) => !persona.archivedAt);
  const out: PersonaSuggestion[] = [];
  for (const relation of signal.relations) {
    if (relation.relationType !== "persona") continue;
    const persona = active.find((candidate) => candidate.id === relation.refId || candidate.title.toLowerCase() === relation.value.toLowerCase());
    if (persona && !out.some((item) => item.personaId === persona.id)) out.push({ personaId: persona.id, reason: "This signal is already linked to this persona." });
  }
  const scored = active
    .filter((persona) => !out.some((item) => item.personaId === persona.id))
    .map((persona) => ({ persona, matches: lensMatches(personaTerms(persona), signal.statement) }))
    .filter((item) => item.matches.length >= 2)
    .sort((left, right) => right.matches.length - left.matches.length || left.persona.title.localeCompare(right.persona.title));
  for (const item of scored) out.push({ personaId: item.persona.id, reason: `The statement mentions ${item.matches.slice(0, 4).join(", ")}, which this persona's knowledge uses.` });
  return out.slice(0, limit);
}

/** Persona proposals whose source is this market evidence, so the page that proposed them can show where they stand. */
export function proposalsFromEvidence(personas: Persona[], evidenceId: string) {
  return personas.flatMap((persona) => persona.proposals
    .filter((proposal) => proposal.source.documentId === `market:${evidenceId}`)
    .map((proposal) => ({
      personaId: persona.id, personaTitle: persona.title, archived: Boolean(persona.archivedAt),
      proposalId: proposal.id, title: proposal.title, status: proposal.status, createdAt: proposal.createdAt, decidedAt: proposal.decidedAt,
      effect: proposal.status === "pending" ? "Waiting for review. Nothing in the persona has changed yet."
        : proposal.status === "accepted" ? "Accepted: now shared knowledge in Customer Journey and Market dossier."
        : "Rejected: not shared knowledge. The source and decision stay in the persona's history.",
    })))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
