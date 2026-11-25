/**
 * Language handling for the geo/language layer. Normalizes the several places a language shows up
 * today (html lang, og:locale, the English name the analysis prompt returns) to a lowercase BCP-47
 * primary tag, and detects a few scripts as a last resort. Any language is accepted: an unknown
 * tag is kept as written rather than rejected, so new languages need no code change.
 */

const NAME_TO_TAG: Record<string, string> = {
  english: "en", german: "de", french: "fr", spanish: "es", italian: "it", portuguese: "pt", dutch: "nl",
  swedish: "sv", norwegian: "no", danish: "da", finnish: "fi", polish: "pl", czech: "cs", russian: "ru",
  ukrainian: "uk", turkish: "tr", arabic: "ar", hebrew: "he", hindi: "hi", japanese: "ja", korean: "ko",
  chinese: "zh", greek: "el", thai: "th", vietnamese: "vi", indonesian: "id",
};

export const ENGLISH_TAG = "en";

/** "en_GB", "de-AT", "German", "DE" -> { tag: "de", region?: "AT" }. Returns null when nothing usable. */
export function normalizeLanguage(input: string | null | undefined): { tag: string; region: string | null } | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  const named = NAME_TO_TAG[raw.toLowerCase()];
  if (named) return { tag: named, region: null };
  const match = /^([a-z]{2,3})(?:[-_]([A-Za-z]{2}|\d{3}))?(?:[-_].*)?$/i.exec(raw);
  if (!match) return null;
  const region = match[2] && match[2].length === 2 ? match[2].toUpperCase() : null;
  return { tag: match[1].toLowerCase(), region };
}

export function isEnglish(tag: string | null | undefined): boolean {
  return normalizeLanguage(tag)?.tag === ENGLISH_TAG;
}

const SCRIPTS: { tag: string; pattern: RegExp }[] = [
  { tag: "ja", pattern: /[぀-ヿ]/ },
  { tag: "ko", pattern: /[가-힯]/ },
  { tag: "zh", pattern: /[一-鿿]/ },
  { tag: "ar", pattern: /[؀-ۿ]/ },
  { tag: "he", pattern: /[֐-׿]/ },
  { tag: "ru", pattern: /[Ѐ-ӿ]/ },
  { tag: "el", pattern: /[Ͱ-Ͽ]/ },
  { tag: "th", pattern: /[฀-๿]/ },
  { tag: "hi", pattern: /[ऀ-ॿ]/ },
];

const STOPWORDS: Record<string, string[]> = {
  en: ["the", "and", "of", "to", "is", "for", "with", "that"],
  de: ["und", "der", "die", "das", "nicht", "mit", "für", "ist"],
  fr: ["les", "des", "est", "pour", "avec", "dans", "une", "que"],
  es: ["los", "las", "para", "con", "una", "por", "que", "del"],
  it: ["che", "per", "con", "della", "sono", "una", "non", "gli"],
  pt: ["uma", "para", "com", "não", "dos", "que", "são", "mais"],
  nl: ["het", "een", "van", "voor", "niet", "met", "zijn", "dat"],
  sv: ["och", "att", "det", "som", "för", "inte", "med", "har"],
};

/**
 * Best-effort detection for text with no declared language. Script ranges settle non-Latin text;
 * Latin text needs a clear stop-word lead, otherwise null (unknown is better than a wrong tag).
 */
export function detectLanguage(text: string): string | null {
  const sample = text.slice(0, 4000);
  for (const { tag, pattern } of SCRIPTS) if (pattern.test(sample)) return tag;
  const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 12) return null;
  const scores = Object.entries(STOPWORDS).map(([tag, list]) => [tag, words.filter((w) => list.includes(w)).length] as const).sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  return best[1] >= 3 && best[1] >= (second?.[1] ?? 0) * 2 ? best[0] : null;
}

/** Declared tags win over detection; the first usable declaration is used. */
export function resolveLanguage(declared: (string | null | undefined)[], text?: string): { tag: string; region: string | null; source: "declared" | "detected" } | null {
  for (const value of declared) {
    const normalized = normalizeLanguage(value);
    if (normalized) return { ...normalized, source: "declared" };
  }
  const detected = text ? detectLanguage(text) : null;
  return detected ? { tag: detected, region: null, source: "detected" } : null;
}

export function needsTranslation(tag: string | null | undefined): boolean {
  const normalized = normalizeLanguage(tag);
  return normalized !== null && normalized.tag !== ENGLISH_TAG;
}
