/**
 * The plain text behind source grades. Kept free of server imports so the register editor
 * and the grade hints in the browser can use it.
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


/** "C2": who published it, and what kind of statement it carries, in one line. */
export function describeGradeCode(code: string): string {
  const grade = parseGrade(code);
  if (!grade) return code;
  return `${CI_RELIABILITY_LABELS[grade.reliability]} · ${CI_CLAIM_TYPE_LABELS[grade.claimType]}`;
}

/** The two letters-and-digits of a grade, for a key shown next to the register. */
export const GRADE_LEGEND = {
  reliability: CI_RELIABILITY_GRADES.map((letter) => [letter, CI_RELIABILITY_LABELS[letter]] as const),
  claimTypes: CI_CLAIM_TYPES.map((digit) => [digit, CI_CLAIM_TYPE_LABELS[digit]] as const),
};
