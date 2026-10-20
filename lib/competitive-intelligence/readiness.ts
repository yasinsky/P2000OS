import type { CiOrganisationCategory, CiSourceClass } from "./types";

/**
 * Declarative readiness service (framework "Data problems" 1, plan section 4.1).
 *
 * Every generated artifact (brief, dossier section, Trends, axis candidates) declares
 * its prerequisites as a list of requirements over the same evidence summary shape.
 * Assessment is deterministic, spends nothing, and reports what is missing in one
 * format so the UI can render a gap list.
 */

export type CiClaimType = 1 | 2 | 3 | 4;

export interface ReadinessEvidence {
  normalizedHash: string;
  publishedAt: string | null;
  retrievedAt: string;
  isOfficialSource?: boolean;
  sourceClass?: CiSourceClass | null;
  claimType?: CiClaimType | null;
}

export interface ReadinessInput {
  evidence: ReadinessEvidence[];
  insights?: Array<{ id: string }>;
  acceptedEvents?: Array<{ id: string }>;
  acceptedSignals?: Array<{ id: string; claimType?: CiClaimType | null; companyId?: string | null }>;
  now: Date;
  category?: CiOrganisationCategory;
}

export interface ReadinessRequirement {
  /** Stable key; the count for this requirement is reported under it. */
  key: string;
  /** Counts the satisfying items. Always evaluated, even when the requirement does not apply. */
  count: (input: ReadinessInput) => number;
  /** Minimum count that satisfies the requirement. */
  min: number;
  /** Gap message when the requirement is not met. */
  message: (count: number) => string;
  /** Optional predicate: when false the requirement is reported but never missing. */
  when?: (input: ReadinessInput) => boolean;
}

export interface ReadinessVerdict {
  status: "ready" | "insufficient";
  missing: string[];
  counts: Record<string, number>;
}

export interface ReadinessDeclaration {
  name: string;
  requirements: ReadinessRequirement[];
  assess: (input: ReadinessInput) => ReadinessVerdict;
}

export function declareReadiness(declaration: {
  name: string;
  requirements: ReadinessRequirement[];
}): ReadinessDeclaration {
  return {
    ...declaration,
    assess(input) {
      const counts: Record<string, number> = {};
      const missing: string[] = [];
      for (const requirement of declaration.requirements) {
        const count = requirement.count(input);
        counts[requirement.key] = count;
        const applies = requirement.when ? requirement.when(input) : true;
        if (applies && count < requirement.min) missing.push(requirement.message(count));
      }
      return { status: missing.length ? "insufficient" : "ready", missing, counts };
    },
  };
}

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}

function atLeast(count: number, singular: string, pluralForm?: string) {
  return count === 1 ? `At least one ${singular}` : `At least ${count} ${plural(count, singular, pluralForm)}`;
}

function evidenceTimestamp(item: ReadinessEvidence) {
  return new Date(item.publishedAt ?? item.retrievedAt).getTime();
}

type RequirementOptions = Partial<Pick<ReadinessRequirement, "message" | "when" | "key">>;

export function minDistinctEvidence(min: number, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "distinctEvidence",
    min,
    count: ({ evidence }) => new Set(evidence.map((item) => item.normalizedHash).filter(Boolean)).size,
    message: options.message ?? ((count) =>
      `${atLeast(min, "distinct evidence record")} ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "is" : "are"} available.`),
    when: options.when,
  };
}

export function minRecentEvidence(days: number, min = 1, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "recentEvidence",
    min,
    count: ({ evidence, now }) => {
      const cutoff = now.getTime() - days * 86_400_000;
      return evidence.filter((item) => {
        const timestamp = evidenceTimestamp(item);
        return Number.isFinite(timestamp) && timestamp >= cutoff;
      }).length;
    },
    message: options.message ?? (() =>
      `${atLeast(min, "evidence record")} retrieved or published in the last ${days} days ${min === 1 ? "is" : "are"} required.`),
    when: options.when,
  };
}

export function minInsights(min = 1, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "insights",
    min,
    count: ({ insights }) => insights?.length ?? 0,
    message: options.message ?? (() =>
      `${atLeast(min, "completed evidence-backed insight")} ${min === 1 ? "is" : "are"} required.`),
    when: options.when,
  };
}

export function officialSourceRequired(options: RequirementOptions & { min?: number } = {}): ReadinessRequirement {
  const min = options.min ?? 1;
  return {
    key: options.key ?? "officialEvidence",
    min,
    count: ({ evidence }) => evidence.filter((item) => item.isOfficialSource).length,
    message: options.message ?? (() =>
      `${atLeast(min, "evidence record")} flagged as an official source (regulator, standards body, or similar) ${min === 1 ? "is" : "are"} required.`),
    when: options.when,
  };
}

export function minSourceClassEvidence(
  classes: CiSourceClass[],
  min: number,
  options: RequirementOptions = {},
): ReadinessRequirement {
  const wanted = new Set<string>(classes);
  return {
    key: options.key ?? `sourceClass:${classes.join("|")}`,
    min,
    count: ({ evidence }) => new Set(
      evidence
        .filter((item) => item.sourceClass && wanted.has(item.sourceClass))
        .map((item) => item.normalizedHash)
        .filter(Boolean),
    ).size,
    message: options.message ?? ((count) =>
      `${atLeast(min, "distinct evidence record")} from ${classes.map((name) => name.replaceAll("_", " ")).join(" or ")} ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "is" : "are"} available.`),
    when: options.when,
  };
}

export function minClaimType(type: CiClaimType, min: number, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? `claimType:${type}`,
    min,
    count: ({ evidence, acceptedSignals }) =>
      evidence.filter((item) => item.claimType === type).length +
      (acceptedSignals ?? []).filter((item) => item.claimType === type).length,
    message: options.message ?? ((count) =>
      `${atLeast(min, `claim-type ${type} item`)} (evidence or accepted signal) ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "is" : "are"} available.`),
    when: options.when,
  };
}

export function minAcceptedEvents(min: number, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "acceptedEvents",
    min,
    count: ({ acceptedEvents }) => acceptedEvents?.length ?? 0,
    message: options.message ?? ((count) =>
      `${atLeast(min, "accepted event")} ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "is" : "are"} available.`),
    when: options.when,
  };
}

export function minAcceptedSignals(min: number, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "acceptedSignals",
    min,
    count: ({ acceptedSignals }) => acceptedSignals?.length ?? 0,
    message: options.message ?? ((count) =>
      `${atLeast(min, "accepted signal")} ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "is" : "are"} available.`),
    when: options.when,
  };
}

/** Distinct companies that have at least one accepted signal (axis candidates need a spread, not one loud company). */
export function minSignalCompanies(min: number, options: RequirementOptions = {}): ReadinessRequirement {
  return {
    key: options.key ?? "signalCompanies",
    min,
    count: ({ acceptedSignals }) => new Set((acceptedSignals ?? []).map((item) => item.companyId).filter(Boolean)).size,
    message: options.message ?? ((count) =>
      `Accepted signals from ${atLeast(min, "company", "companies")} ${min === 1 ? "is" : "are"} required; ${count} ${count === 1 ? "has" : "have"} any.`),
    when: options.when,
  };
}

/**
 * Trends (timeline PRD): a trend summarises how a company or the market evolved, so it
 * needs accepted events to cite. Accepted signals enrich a trend when present; their
 * count is reported but never blocks.
 */
export const TRENDS_READINESS = declareReadiness({
  name: "trends",
  requirements: [
    minAcceptedEvents(3, {
      message: (count) => `Trends need at least 3 accepted events to cite; ${count} ${count === 1 ? "is" : "are"} available.`,
    }),
    minAcceptedSignals(1, { when: () => false }),
  ],
});

/**
 * Positioning-axis candidates (framework D3): suggested only from accepted signals spread
 * over at least three companies, with enough self-descriptions (claim type 2) to show how
 * each company positions itself. Axes stay manual until this declaration is met.
 */
export const AXIS_CANDIDATE_READINESS = declareReadiness({
  name: "axis_candidates",
  requirements: [
    minSignalCompanies(3, {
      message: (count) => `Axis candidates need accepted signals from at least 3 companies; ${count} ${count === 1 ? "has" : "have"} any.`,
    }),
    {
      ...minClaimType(2, 3, {
        message: (count) => `Axis candidates need at least 3 accepted self-description (claim-type 2) signals; ${count} ${count === 1 ? "is" : "are"} available.`,
      }),
      count: ({ acceptedSignals }) => (acceptedSignals ?? []).filter((signal) => signal.claimType === 2).length,
    },
  ],
});
