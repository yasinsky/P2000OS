import { sourceClassOf } from "./grades";
import {
  CI_CHECKLIST_SOURCE_CLASSES,
  CI_MANIFEST_DECISIONS,
  type CiCoverageState,
  type CiManifestDecision,
} from "./onboarding-vocabulary";
import type {
  CiScanManifestEntry,
  CiSource,
  CiSourceClass,
  CiSourceMonitoringState,
} from "./types";

export * from "./onboarding-vocabulary";

/**
 * Source-class coverage (onboarding step 2 and the setup dashboard, PRD C).
 * A read-only projection of what the scan manifest found and which sources are
 * configured, per company and source class. Nothing here fetches or writes.
 */

export interface CiCoverageCell {
  sourceClass: CiSourceClass;
  state: CiCoverageState;
  /** The decision in force: configured sources win, then the scanner's manifest decision. */
  decision: CiManifestDecision | null;
  /** True when a person set the decision (a configured source exists for this class). */
  decided: boolean;
  urls: string[];
  sourceIds: string[];
  /** Best URL to start monitoring from when the person chooses Monitor. */
  primaryUrl: string | null;
}

export interface CiCompanyCoverage {
  companyId: string;
  companyName: string;
  isSelf: boolean;
  scanned: boolean;
  cells: CiCoverageCell[];
}

export type CoverageManifestRow = Pick<
  CiScanManifestEntry,
  "requestedUrl" | "finalUrl" | "sourceClass" | "accessMode" | "decision" | "collectionStatus" | "safeErrorCode"
> & { companyId: string };

export type CoverageSource = Pick<CiSource, "id" | "companyId" | "sourceType" | "url" | "canonicalUrl" | "enabled" | "monitoringState">;

const BLOCKING_CODES = new Set(["ROBOTS_BLOCKED", "AUTHENTICATION_REQUIRED", "CROSS_DOMAIN_REDIRECT"]);

function monitoringToDecision(state: CiSourceMonitoringState): CiManifestDecision {
  return state === "blocked" ? "needs_manual_access" : state;
}

/** Most common value; ties go to the earliest in `order`. */
function dominant<T extends string>(values: T[], order: readonly T[]): T | null {
  if (!values.length) return null;
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || order.indexOf(left[0]) - order.indexOf(right[0]))[0][0];
}

export function projectCoverageCell(
  sourceClass: CiSourceClass,
  manifest: CoverageManifestRow[],
  sources: CoverageSource[],
): CiCoverageCell {
  const rows = manifest.filter((row) => row.sourceClass === sourceClass);
  const configured = sources.filter((source) => sourceClassOf(source) === sourceClass);
  // Search-grounded discovery records citations as indexed_only; a citation whose fetch failed carries an error code and is not usable.
  const captured = rows.filter((row) =>
    (row.accessMode === "collectable" || row.accessMode === "indexed_only") &&
    (row.collectionStatus === "captured" || (row.collectionStatus === "indexed_only" && !row.safeErrorCode)));
  let state: CiCoverageState;
  if (captured.length || configured.some((source) => source.monitoringState !== "blocked")) state = "found";
  else if (rows.some((row) => row.accessMode === "adapter_required" || row.accessMode === "manual_required")) state = "needs_adapter";
  else if (configured.length || rows.some((row) => row.accessMode === "blocked_unsupported" || (row.accessMode === "indexed_only" && Boolean(row.safeErrorCode)) || (row.safeErrorCode && BLOCKING_CODES.has(row.safeErrorCode)) || row.collectionStatus === "failed")) state = "blocked";
  else state = "not_found";
  const decision = configured.length
    ? dominant(configured.map((source) => monitoringToDecision(source.monitoringState)), CI_MANIFEST_DECISIONS)
    : dominant(rows.map((row) => row.decision), CI_MANIFEST_DECISIONS);
  const urls = [...new Set([
    ...configured.map((source) => source.canonicalUrl),
    ...rows.map((row) => row.finalUrl ?? row.requestedUrl),
  ])];
  const primary = configured[0]?.canonicalUrl ?? captured[0]?.finalUrl ?? captured[0]?.requestedUrl ?? rows[0]?.finalUrl ?? rows[0]?.requestedUrl ?? null;
  return {
    sourceClass,
    state,
    decision,
    decided: configured.length > 0,
    urls: urls.slice(0, 6),
    sourceIds: configured.map((source) => source.id),
    primaryUrl: primary,
  };
}

export function projectCoverage(input: {
  companies: Array<{ id: string; name: string; isSelf: boolean; scanned: boolean }>;
  manifest: CoverageManifestRow[];
  sources: CoverageSource[];
  classes?: readonly CiSourceClass[];
}): CiCompanyCoverage[] {
  const classes = input.classes ?? CI_CHECKLIST_SOURCE_CLASSES;
  return [...input.companies]
    .sort((left, right) => Number(right.isSelf) - Number(left.isSelf) || left.name.localeCompare(right.name))
    .map((company) => {
      const manifest = input.manifest.filter((row) => row.companyId === company.id);
      const sources = input.sources.filter((source) => source.companyId === company.id);
      return {
        companyId: company.id,
        companyName: company.name,
        isSelf: company.isSelf,
        scanned: company.scanned || manifest.length > 0,
        cells: classes.map((sourceClass) => projectCoverageCell(sourceClass, manifest, sources)),
      };
    });
}

