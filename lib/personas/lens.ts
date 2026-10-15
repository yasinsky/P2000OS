import type { Persona } from "./types";
import { sharedKnowledge } from "./knowledge";

// The persona lens is deterministic: a persona's priorities are the most
// frequent meaningful words in its summary, pain point, value angle and
// source-backed knowledge. Text that mentions them is re-weighted and
// highlighted. No model is called, and nothing is stored.

const STOP = new Set([
  "about", "across", "after", "again", "against", "also", "because", "before", "being", "between", "both", "could",
  "their", "there", "these", "those", "through", "under", "until", "using", "where", "which", "while", "with", "within",
  "without", "would", "should", "other", "such", "than", "that", "then", "them", "they", "this", "what", "when", "will",
  "have", "from", "into", "more", "most", "over", "some", "each", "only", "very", "often", "must", "need", "needs",
  "team", "teams", "company", "companies", "business", "owner", "responsible", "accountable", "primary",
]);

function tokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}][\p{L}\p{N}-]{4,}/gu) ?? [];
}

export const LENS_MAX_TERMS = 40;
export const LENS_MAX_BOOST = 15;

export function personaTerms(persona: Persona): string[] {
  const knowledge = sharedKnowledge(persona).knowledge.map((block) => `${block.title} ${block.content}`);
  const weighted = [
    ...tokens(`${persona.roleGroup} ${persona.summary} ${persona.primaryPainPoint} ${persona.primaryValueAngle}`).flatMap((token) => [token, token]),
    ...knowledge.flatMap(tokens),
  ].filter((token) => !STOP.has(token));
  const counts = new Map<string, number>();
  for (const token of weighted) counts.set(token, (counts.get(token) ?? 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, LENS_MAX_TERMS)
    .map(([term]) => term);
}

/** Distinct persona terms present in the text (whole-word, case-insensitive). */
export function lensMatches(terms: string[], text: string): string[] {
  const words = new Set(tokens(text));
  return terms.filter((term) => words.has(term));
}

/** Boost in ranking points: 3 per distinct matched term, capped. */
export function lensBoost(matches: string[]): number {
  return Math.min(LENS_MAX_BOOST, matches.length * 3);
}
