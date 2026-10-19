import { sourceClassOf } from "./grades";
import type {
  CiScanManifestEntry,
  CiSource,
  CiSourceClass,
  CiSourceMonitoringState,
} from "./types";

/**
 * Source-class coverage (onboarding step 2 and the setup dashboard, PRD C).
 * A read-only projection of what the scan manifest found and which sources are
 * configured, per company and source class. Nothing here fetches or writes.
 */

export type CiManifestDecision = CiScanManifestEntry["decision"];
export const CI_MANIFEST_DECISIONS: readonly CiManifestDecision[] = [
  "monitor",
  "collect_once",
  "ignore",
  "needs_manual_access",
];

export type CiCoverageState = "found" | "not_found" | "needs_adapter" | "blocked";

/** The checklist rows, in the order the PRD lists them. */
export const CI_CHECKLIST_SOURCE_CLASSES: readonly CiSourceClass[] = [
  "corporate_website",
  "product_documentation",
  "support_site",
  "release_notes",
  "newsroom",
  "blog",
  "linkedin",
  "review_site",
  "youtube",
  "public_newsletter",
  "event_website",
];

export const CI_SOURCE_CLASS_LABELS: Record<CiSourceClass, string> = {
  corporate_website: "Website pages",
  product_documentation: "Product documentation",
  blog: "Blog",
  release_notes: "Release notes",
  newsroom: "Newsroom & press",
  press_release_service: "Press release service",
  linkedin: "LinkedIn page",
  youtube: "Video channel",
  podcast_transcript: "Podcast transcripts",
  business_database: "Business database",
  web_archive: "Web archive",
  public_newsletter: "Public newsletter",
  event_website: "Events & webinars",
  review_site: "Review sites",
  support_site: "Support site",
};

/** What each class tells you, for the checklist row hint. */
export const CI_SOURCE_CLASS_HINTS: Partial<Record<CiSourceClass, string>> = {
  corporate_website: "Product, mission and vertical pages: what they promise and who they sell to.",
  product_documentation: "How the product works.",
  support_site: "How the product works in practice.",
  release_notes: "Delivery history, one to two years back.",
  newsroom: "Announcements and press releases.",
  blog: "Positioning and thought leadership.",
  linkedin: "Detected only. LinkedIn is not crawled; read it yourself.",
  review_site: "G2, Capterra, Trustpilot, SourceForge.",
  youtube: "Detected only. A transcript adapter is future work.",
  public_newsletter: "Public newsletter archive.",
  event_website: "Events, webinars and conference appearances.",
};

export const CI_COVERAGE_STATE_LABELS: Record<CiCoverageState, string> = {
  found: "Found",
  not_found: "Not found",
  needs_adapter: "Needs adapter",
  blocked: "Blocked",
};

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
  const captured = rows.filter((row) => row.collectionStatus === "captured" && (row.accessMode === "collectable" || row.accessMode === "indexed_only"));
  let state: CiCoverageState;
  if (captured.length || configured.some((source) => source.monitoringState !== "blocked")) state = "found";
  else if (rows.some((row) => row.accessMode === "adapter_required" || row.accessMode === "manual_required")) state = "needs_adapter";
  else if (configured.length || rows.some((row) => row.accessMode === "blocked_unsupported" || (row.safeErrorCode && BLOCKING_CODES.has(row.safeErrorCode)) || row.collectionStatus === "failed")) state = "blocked";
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

export function isManifestDecision(value: unknown): value is CiManifestDecision {
  return typeof value === "string" && (CI_MANIFEST_DECISIONS as readonly string[]).includes(value);
}
