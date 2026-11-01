import { AUTO_FILE_MIN_CONFIDENCE } from "./auto-filing";
import type { CompanyGap } from "./gap-check";

/**
 * Questions for you: what extraction was unsure about, then gaps search can't fill.
 * Shown one at a time. An answer is saved as an annotation, which later extraction for
 * that company reads, and that question isn't asked again. Client-safe.
 */

export const ANSWER_ENTITY_TYPE = "assistant_question";

export interface UnsureItem {
  kind: "signal" | "event";
  id: string;
  companyId: string;
  companyName: string;
  text: string;
  confidence: number;
}

export interface AssistantQuestion {
  key: string;
  companyId: string;
  companyName: string;
  text: string;
  context: string;
}

const KEY_PATTERN = /^([^|]{1,100})\|(signal|event|gap)\|.{1,160}$/;

/** The company a question key belongs to, or null when the key isn't one of ours. */
export function questionCompanyId(key: string) {
  return key.match(KEY_PATTERN)?.[1] ?? null;
}

export function buildQuestions(input: { unsure: UnsureItem[]; gaps: CompanyGap[]; answered: ReadonlySet<string> }): AssistantQuestion[] {
  // Older proposals can be confident: those belong to the review queue, not here.
  const unsure = input.unsure.filter((item) => item.confidence < AUTO_FILE_MIN_CONFIDENCE).sort((left, right) => left.confidence - right.confidence).map((item): AssistantQuestion => ({
    key: `${item.companyId}|${item.kind}|${item.id}`,
    companyId: item.companyId,
    companyName: item.companyName,
    text: `Is this right about ${item.companyName}? "${item.text}"`,
    context: `The AI was ${item.confidence}% confident, so it wasn't filed.`,
  }));
  const gaps = input.gaps.filter((gap) => !gap.researchable).map((gap): AssistantQuestion => ({
    key: gap.key, companyId: gap.companyId, companyName: gap.companyName, text: gap.question, context: gap.detail,
  }));
  return [...unsure, ...gaps].filter((question) => !input.answered.has(question.key));
}
