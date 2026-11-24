import { resolveTimePhrase } from "./relative-time";

/**
 * One date for a signal and what kind of date it is. A stated date (the statement names the day)
 * or a publication date can order companies against each other; a first capture only says "we saw
 * it by then" and never orders anything. A signal with neither is a standing fact, not a move.
 */

export type SignalDateKind = "stated" | "published" | "seen_by";

export interface SignalDate {
  /** Whole day, YYYY-MM-DD. */
  date: string;
  kind: SignalDateKind;
}

export interface SignalDateInput {
  /** Values of the signal's time relations ("15 October 2026", "Q2 2026"). */
  timePhrases: string[];
  publishedAt: string | null;
  firstSeenAt: string | null;
  /** Today; a stated date after it is a plan or a deadline, not a move. */
  now: Date;
}

const validDay = (value: string | null) => (value && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString().slice(0, 10) : null);

export function signalDate(input: SignalDateInput): SignalDate | null {
  const published = validDay(input.publishedAt);
  const today = input.now.toISOString().slice(0, 10);
  const anchor = published ?? validDay(input.firstSeenAt);
  const stated = input.timePhrases.flatMap((phrase) => {
    const interval = resolveTimePhrase(phrase, anchor);
    return interval?.precision === "day" && interval.start && interval.start <= today ? [interval.start] : [];
  }).sort()[0];
  if (stated) return { date: stated, kind: "stated" };
  if (published) return { date: published, kind: "published" };
  const seen = validDay(input.firstSeenAt);
  return seen ? { date: seen, kind: "seen_by" } : null;
}

/** Only these can say who moved first. */
export const canOrder = (date: SignalDate | null): date is SignalDate & { kind: "stated" | "published" } => date !== null && date.kind !== "seen_by";
