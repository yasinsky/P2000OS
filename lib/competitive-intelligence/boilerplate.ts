/**
 * Site-wide boilerplate (a footer notice, a banner, a cookie line) repeats word for word on many
 * pages of one company. The extractor words it differently on each page, and every wording looks
 * like a new signal. A line already seen on an earlier page of the company is not shown again.
 * Pure; the pages come from the store.
 */
import { normalizeEvidenceText } from "./content";
import { splitEvidenceLine } from "./profile-scan";

/** Shorter lines ("Contact us", "Pricing") repeat by nature and can carry a fact. */
export const BOILERPLATE_MIN_CHARS = 40;

export function boilerplateEnabled(env: Record<string, string | undefined> | undefined = globalThis.process?.env) {
  return env?.SIGNAL_BOILERPLATE_FILTER?.trim().toLowerCase() !== "off";
}

/** The comparison key of a line: case, spacing and punctuation do not make a different line. */
export function lineKey(text: string): string | null {
  const key = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, " ").trim();
  return key.length >= BOILERPLATE_MIN_CHARS ? key : null;
}

/** The keys of every long-enough line of the given pages. */
export function pageLineKeys(pages: string[]): Set<string> {
  const keys = new Set<string>();
  for (const page of pages) {
    for (const line of normalizeEvidenceText(page).split("\n").flatMap(splitEvidenceLine)) {
      const key = lineKey(line);
      if (key) keys.add(key);
    }
  }
  return keys;
}

/** Keeps the spans that no earlier page already carried. Span ids are untouched, so citations stay valid. */
export function withoutRepeatedLines<T extends { text: string }>(spans: T[], seen: Set<string>): T[] {
  if (!seen.size) return spans;
  return spans.filter((span) => {
    const key = lineKey(span.text);
    return !key || !seen.has(key);
  });
}
