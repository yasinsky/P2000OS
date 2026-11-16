import { classifyDiscoverySource } from "./profile-scan";
import { CI_SOURCE_CLASSES, type CiSource, type CiSourceClass } from "./types";

/**
 * Two-axis source grades (framework D1, adapted from the NATO Admiralty system).
 * Axis 1: who publishes (A official record … E unverified public).
 * Axis 2: what kind of statement the class usually carries (1 verifiable fact … 4 opinion).
 * A grade is a treatment hint for downstream consumers, never a good/bad score.
 */

export const CI_RELIABILITY_GRADES = ["A", "B", "C", "D", "E"] as const;
export type CiReliabilityGrade = (typeof CI_RELIABILITY_GRADES)[number];
export const CI_CLAIM_TYPES = [1, 2, 3, 4] as const;
export type CiClaimType = (typeof CI_CLAIM_TYPES)[number];

export interface CiSourceGrade {
  reliability: CiReliabilityGrade;
  claimType: CiClaimType;
}

export const CI_RELIABILITY_LABELS: Record<CiReliabilityGrade, string> = {
  A: "Official record",
  B: "Structured third party",
  C: "Company-owned media",
  D: "Affiliated individuals",
  E: "Unverified public",
};

export const CI_CLAIM_TYPE_LABELS: Record<CiClaimType, string> = {
  1: "verifiable fact",
  2: "self-description",
  3: "third-party experience",
  4: "opinion or speculation",
};

const DEFAULT_GRADES: Record<CiSourceClass, CiSourceGrade> = {
  corporate_website: { reliability: "C", claimType: 2 },
  product_pages: { reliability: "C", claimType: 2 },
  product_documentation: { reliability: "C", claimType: 1 },
  blog: { reliability: "C", claimType: 2 },
  release_notes: { reliability: "C", claimType: 1 },
  newsroom: { reliability: "C", claimType: 2 },
  press_release_service: { reliability: "C", claimType: 2 },
  linkedin: { reliability: "C", claimType: 2 },
  youtube: { reliability: "C", claimType: 2 },
  podcast_transcript: { reliability: "D", claimType: 2 },
  business_database: { reliability: "B", claimType: 1 },
  web_archive: { reliability: "C", claimType: 2 },
  public_newsletter: { reliability: "C", claimType: 2 },
  event_website: { reliability: "B", claimType: 1 },
  review_site: { reliability: "B", claimType: 3 },
  support_site: { reliability: "C", claimType: 1 },
  careers: { reliability: "C", claimType: 2 },
};

/**
 * Deterministic default per source class. An official source (regulator, standards body)
 * is an official record of verifiable facts: A1, whatever its page looks like.
 */
export function defaultGrade(sourceClass: CiSourceClass, options: { isOfficialSource?: boolean } = {}): CiSourceGrade {
  if (options.isOfficialSource) return { reliability: "A", claimType: 1 };
  return DEFAULT_GRADES[sourceClass] ?? DEFAULT_GRADES.corporate_website;
}

export function formatGrade(grade: CiSourceGrade) {
  return `${grade.reliability}${grade.claimType}`;
}

export function parseGrade(value: string | null | undefined): CiSourceGrade | null {
  if (!value) return null;
  const match = /^([A-E])([1-4])$/.exec(value.trim().toUpperCase());
  if (!match) return null;
  return {
    reliability: match[1] as CiReliabilityGrade,
    claimType: Number(match[2]) as CiClaimType,
  };
}

/** Plain-language tooltip for a grade, e.g. "Company-owned source, self-description. …". */
export function explainGrade(grade: CiSourceGrade) {
  const who = CI_RELIABILITY_LABELS[grade.reliability];
  const what = CI_CLAIM_TYPE_LABELS[grade.claimType];
  const hint = grade.claimType === 2
    ? "Tells you what they promise, not what the product verifiably does."
    : grade.claimType === 1
      ? "Treat as checkable facts: dates, versions, published prices, entities."
      : grade.claimType === 3
        ? "Reported experience of others; corroborate across several accounts."
        : "Opinion or speculation; useful as a signal of narrative, not of fact.";
  return `${who}, ${what}. ${hint}`;
}

/** Legacy ci_sources.source_type values map onto the controlled source classes. */
const SOURCE_TYPE_CLASSES: Record<string, CiSourceClass> = {
  blog: "blog",
  newsroom: "newsroom",
  "release-notes": "release_notes",
  release_notes: "release_notes",
  documentation: "product_documentation",
  docs: "product_documentation",
  support: "support_site",
  reviews: "review_site",
  linkedin: "linkedin",
  youtube: "youtube",
  podcast: "podcast_transcript",
  newsletter: "public_newsletter",
  event: "event_website",
  archive: "web_archive",
  database: "business_database",
};

export function sourceClassOf(source: Pick<CiSource, "sourceType" | "url">): CiSourceClass {
  const controlled = CI_SOURCE_CLASSES.find((item) => item === source.sourceType.toLowerCase());
  if (controlled) return controlled;
  const byType = SOURCE_TYPE_CLASSES[source.sourceType.toLowerCase()];
  if (byType) return byType;
  try {
    return classifyDiscoverySource(source.url).sourceClass;
  } catch {
    return "corporate_website";
  }
}

export interface CiEffectiveGrade {
  grade: CiSourceGrade;
  code: string;
  origin: "override" | "recorded" | "default";
  sourceClass: CiSourceClass;
  defaultGrade: CiSourceGrade;
}

/** The grade shown in the register: a manual override wins, then the recorded default, then the class default. */
export function effectiveGrade(
  source: Pick<CiSource, "sourceType" | "url" | "isOfficialSource"> &
    Partial<Pick<CiSource, "reliabilityGrade" | "gradeOverride">>,
): CiEffectiveGrade {
  const sourceClass = sourceClassOf(source);
  const fallback = defaultGrade(sourceClass, { isOfficialSource: source.isOfficialSource });
  const override = parseGrade(source.gradeOverride);
  if (override) return { grade: override, code: formatGrade(override), origin: "override", sourceClass, defaultGrade: fallback };
  const recorded = parseGrade(source.reliabilityGrade);
  if (recorded) return { grade: recorded, code: formatGrade(recorded), origin: "recorded", sourceClass, defaultGrade: fallback };
  return { grade: fallback, code: formatGrade(fallback), origin: "default", sourceClass, defaultGrade: fallback };
}
