import { candidateOwnership, refinedSourceClass, THIRD_PARTY_BY_NATURE, type CandidateOwnership } from "./candidate-identity";
import { CI_SOURCE_CLASS_LABELS } from "./onboarding-vocabulary";
import { pageNameFromUrl } from "./site-structure";
import { defaultGrade, effectiveGrade, explainGrade, formatGrade, type CiEffectiveGrade } from "./grades";
import type { CiScanManifestEntry, CiSource, CiSourceClass, CiSourceMonitoringState } from "./types";

/**
 * Source register (company dossier PRD, framework D1). One projection used by
 * Dataset → Sources, the company Sources tab and dossier section 7: every configured
 * source plus the discovered-but-not-monitored candidates from scan manifests, each
 * with a class, a grade (default or manual override), a monitoring state, the last
 * check, the note and how much evidence it produced. Pure: the repository supplies rows.
 */

export type SourceRegisterState = CiSourceMonitoringState;

export interface SourceRegisterRow {
  kind: "source" | "candidate";
  id: string;
  companyId: string;
  companyName: string | null;
  companyStatus: "active" | "archived";
  label: string;
  url: string;
  sourceClass: CiSourceClass;
  grade: CiEffectiveGrade;
  gradeExplanation: string;
  monitoringState: SourceRegisterState;
  /** Sources only: hours between scheduled scans. */
  cadenceHours: number | null;
  /** Candidates only: how the scan classified access. */
  accessMode: CiScanManifestEntry["accessMode"] | null;
  latestStatus: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  note: string | null;
  evidenceCount: number;
  /** Candidates only: third-party pages may be about a different organisation with the same name. */
  ownership: CandidateOwnership;
}

export interface RegisterCandidate {
  id: string;
  companyId: string;
  companyName: string | null;
  companyStatus: "active" | "archived";
  requestedUrl: string;
  finalUrl: string | null;
  sourceClass: CiSourceClass;
  accessMode: CiScanManifestEntry["accessMode"];
  decision: CiScanManifestEntry["decision"];
  evidenceId: string | null;
  createdAt: string;
  /** The company's own declared URLs. Absent means there is nothing to check identity against. */
  officialUrls?: Array<string | null>;
}

export const REGISTER_STATE_LABELS: Record<SourceRegisterState, string> = {
  monitor: "Selected for capture",
  collect_once: "Collect once",
  ignore: "Ignored",
  needs_manual_access: "Needs manual access",
  blocked: "Blocked",
};

function urlKey(value: string) {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.hostname.toLowerCase().replace(/^www\./, "")}${path}${url.search}`;
  } catch {
    return value.trim().toLowerCase();
  }
}

function candidateState(candidate: RegisterCandidate): SourceRegisterState {
  if (candidate.accessMode === "blocked_unsupported") return "blocked";
  if (candidate.decision === "monitor") return "collect_once";
  return candidate.decision;
}

/** Candidates whose access the system cannot handle: they surface in the dossier's open gaps. */
export function registerNeedsAttention(row: SourceRegisterRow) {
  if (row.ownership === "third_party" && !THIRD_PARTY_BY_NATURE.includes(row.sourceClass)) return false;
  return row.monitoringState === "needs_manual_access" ||
    row.monitoringState === "blocked" ||
    row.accessMode === "adapter_required" ||
    row.accessMode === "manual_required";
}

export function buildSourceRegister(input: {
  sources: CiSource[];
  evidenceCounts?: Map<string, number>;
  lastSuccess?: Map<string, string>;
  candidates?: RegisterCandidate[];
}): SourceRegisterRow[] {
  const rows: SourceRegisterRow[] = input.sources.map((source) => {
    const grade = effectiveGrade(source);
    return {
      kind: "source",
      id: source.id,
      companyId: source.companyId,
      companyName: source.companyName ?? null,
      companyStatus: source.companyStatus ?? "active",
      label: source.label,
      url: source.canonicalUrl || source.url,
      sourceClass: grade.sourceClass,
      grade,
      gradeExplanation: explainGrade(grade.grade),
      monitoringState: source.monitoringState ?? "monitor",
      cadenceHours: source.cadenceHours,
      accessMode: null,
      latestStatus: source.latestStatus,
      lastCheckedAt: source.lastCheckedAt,
      lastSuccessAt: input.lastSuccess?.get(source.id) ?? null,
      note: source.registerNote,
      evidenceCount: input.evidenceCounts?.get(source.id) ?? 0,
      ownership: "official",
    };
  });
  const configured = new Set(input.sources.flatMap((source) => [`${source.companyId}|${urlKey(source.canonicalUrl)}`, `${source.companyId}|${urlKey(source.url)}`]));
  const seen = new Map<string, RegisterCandidate>();
  const counts = new Map<string, number>();
  const configuredUrls = (companyId: string) => input.sources.filter((source) => source.companyId === companyId).flatMap((source) => [source.url, source.canonicalUrl]);
  // Newest manifest entry per company and URL wins; every entry that collected evidence counts.
  for (const candidate of [...(input.candidates ?? [])].sort((left, right) => right.createdAt.localeCompare(left.createdAt))) {
    const key = `${candidate.companyId}|${urlKey(candidate.finalUrl ?? candidate.requestedUrl)}`;
    if (configured.has(key) || configured.has(`${candidate.companyId}|${urlKey(candidate.requestedUrl)}`)) continue;
    if (candidate.evidenceId) counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!seen.has(key)) seen.set(key, candidate);
  }
  for (const [key, stored] of seen) {
    // Rows filed before the site-structure rules read "website page"; the URL says what they are.
    const candidate = { ...stored, sourceClass: refinedSourceClass(stored.sourceClass, stored.finalUrl ?? stored.requestedUrl) };
    const pageName = pageNameFromUrl(candidate.finalUrl ?? candidate.requestedUrl);
    const base = defaultGrade(candidate.sourceClass);
    const grade: CiEffectiveGrade = { grade: base, code: formatGrade(base), origin: "default", sourceClass: candidate.sourceClass, defaultGrade: base };
    rows.push({
      kind: "candidate",
      id: candidate.id,
      companyId: candidate.companyId,
      companyName: candidate.companyName,
      companyStatus: candidate.companyStatus,
      label: pageName ? `${CI_SOURCE_CLASS_LABELS[candidate.sourceClass]} · ${pageName}` : CI_SOURCE_CLASS_LABELS[candidate.sourceClass],
      url: candidate.finalUrl ?? candidate.requestedUrl,
      sourceClass: candidate.sourceClass,
      grade,
      gradeExplanation: explainGrade(base),
      monitoringState: candidateState(candidate),
      cadenceHours: null,
      accessMode: candidate.accessMode,
      latestStatus: null,
      lastCheckedAt: candidate.createdAt,
      lastSuccessAt: candidate.evidenceId ? candidate.createdAt : null,
      note: null,
      evidenceCount: counts.get(key) ?? 0,
      ownership: candidate.officialUrls
        ? candidateOwnership(candidate.finalUrl ?? candidate.requestedUrl, [...candidate.officialUrls, ...configuredUrls(candidate.companyId)])
        : "official",
    });
  }
  return rows.sort((left, right) =>
    (left.companyName ?? "").localeCompare(right.companyName ?? "") ||
    Number(left.kind === "candidate") - Number(right.kind === "candidate") ||
    left.label.localeCompare(right.label));
}
