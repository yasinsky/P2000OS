import type { CiCompanyCoverage } from "./coverage";
import { CI_SOURCE_CLASS_LABELS } from "./onboarding-vocabulary";
import type { CiSourceClass } from "./types";

/**
 * Gap check: what you know about your own company that you don't know about each
 * competitor, by source class, content type and period. Deterministic, so opening it
 * costs nothing. Each gap carries a research question for the existing gap search, or
 * is marked as something only you can answer. Client-safe: no server imports.
 */

export const GAP_WINDOW_MONTHS = 18;
const MAX_CONTENT_GAPS = 5;

export type GapKind = "source_class" | "content_type" | "period";

export interface GapEvidenceRow {
  companyId: string;
  sourceClass: CiSourceClass | null;
  categories: string[];
  publishedAt: string | null;
}

export interface CompanyGap {
  key: string;
  companyId: string;
  companyName: string;
  kind: GapKind;
  label: string;
  detail: string;
  question: string;
  /** False when search can't help, so the question goes to you instead. */
  researchable: boolean;
}

export interface CompanyGapCheck {
  companyId: string;
  companyName: string;
  evidenceCount: number;
  gaps: CompanyGap[];
}

export interface GapCheck {
  ownName: string | null;
  companies: CompanyGapCheck[];
}

export function quarterOf(date: string) {
  const year = date.slice(0, 4);
  const month = Number(date.slice(5, 7));
  return `${year} Q${Math.ceil(month / 3)}`;
}

function countBy(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function runGapCheck(input: {
  companies: Array<{ id: string; name: string; isSelf: boolean; websiteUrl: string | null }>;
  coverage: CiCompanyCoverage[];
  rows: GapEvidenceRow[];
  now: Date;
}): GapCheck {
  const own = input.companies.find((company) => company.isSelf);
  if (!own) return { ownName: null, companies: [] };
  const cutoff = new Date(input.now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - GAP_WINDOW_MONTHS);
  const cutoffDate = cutoff.toISOString();
  const profile = (companyId: string) => {
    const rows = input.rows.filter((row) => row.companyId === companyId);
    return {
      total: rows.length,
      classes: countBy(rows.flatMap((row) => row.sourceClass ?? [])),
      categories: countBy(rows.flatMap((row) => row.categories)),
      quarters: countBy(rows.flatMap((row) => row.publishedAt && row.publishedAt >= cutoffDate ? quarterOf(row.publishedAt) : [])),
    };
  };
  const mine = profile(own.id);
  const companies = input.companies.filter((company) => !company.isSelf).map((company): CompanyGapCheck => {
    const theirs = profile(company.id);
    const cells = input.coverage.find((row) => row.companyId === company.id)?.cells ?? [];
    const noWebsite = !company.websiteUrl;
    const gap = (kind: GapKind, slug: string, label: string, detail: string, question: string, researchable: boolean): CompanyGap => ({
      key: `${company.id}|gap|${kind}:${slug}`, companyId: company.id, companyName: company.name, kind, label, detail, question, researchable,
    });
    const unreachable = (what: string) => noWebsite
      ? `There's no website on file for ${company.name}. What is it, and where would I find their ${what}?`
      : `I can't reach ${company.name}'s ${what}. Do you know where it lives, or have something you can paste or upload?`;
    const gaps: CompanyGap[] = [];
    for (const [sourceClass, count] of mine.classes) {
      if (theirs.classes.get(sourceClass)) continue;
      const label = CI_SOURCE_CLASS_LABELS[sourceClass as CiSourceClass] ?? sourceClass;
      const blocked = ["blocked", "needs_adapter"].includes(cells.find((cell) => cell.sourceClass === sourceClass)?.state ?? "");
      const researchable = !noWebsite && !blocked;
      gaps.push(gap("source_class", sourceClass, label, `${own.name} has ${plural(count, "item")}, ${company.name} has none.`,
        researchable ? `What does ${company.name} publish in its ${label.toLowerCase()}? Find the official page and recent items.` : unreachable(label.toLowerCase()), researchable));
    }
    const missingTopics = [...mine.categories].filter(([category]) => !theirs.categories.get(category)).sort((left, right) => right[1] - left[1]).slice(0, MAX_CONTENT_GAPS);
    for (const [category, count] of missingTopics) {
      gaps.push(gap("content_type", category.toLowerCase().replace(/[^a-z0-9]+/g, "-"), category, `${own.name} has ${plural(count, "item")} on this, ${company.name} has none.`,
        noWebsite ? unreachable(`material on ${category.toLowerCase()}`) : `What has ${company.name} said about ${category.toLowerCase()}?`, !noWebsite));
    }
    const missingQuarters = [...mine.quarters.keys()].filter((quarter) => !theirs.quarters.get(quarter)).sort();
    if (missingQuarters.length) {
      const span = missingQuarters.join(", ");
      gaps.push(gap("period", span.replace(/\W+/g, "-"), `Dated items: ${span}`, `${own.name} has dated items for these periods, ${company.name} has none.`,
        noWebsite ? unreachable(`announcements for ${span}`) : `What did ${company.name} announce or release in ${span}?`, !noWebsite));
    }
    return { companyId: company.id, companyName: company.name, evidenceCount: theirs.total, gaps };
  });
  return { ownName: own.name, companies: companies.sort((left, right) => right.gaps.length - left.gaps.length || left.companyName.localeCompare(right.companyName)) };
}

/** The class a source-class gap is about, from its key (`{company}|gap|source_class:{class}`). */
export function gapSourceClass(gap: CompanyGap): string | null {
  return gap.kind === "source_class" ? (gap.key.split("source_class:")[1] ?? null) : null;
}

/** Grid cells are keyed `{companyId}:{sourceClass}`. */
export const gapCellKey = (companyId: string, sourceClass: string) => `${companyId}:${sourceClass}`;

/**
 * Source-class gaps that fall on a column of the coverage grid are shown on that cell, so the same fact is not listed twice.
 * Everything else (topics, periods, classes the grid has no column for) stays in the list.
 */
export function splitGapsForGrid(check: GapCheck, gridClasses: readonly string[]): { inGrid: Map<string, CompanyGap>; rest: GapCheck } {
  const inGrid = new Map<string, CompanyGap>();
  const rest: GapCheck = {
    ...check,
    companies: check.companies.map((company) => ({
      ...company,
      gaps: company.gaps.filter((gap) => {
        const sourceClass = gapSourceClass(gap);
        if (!sourceClass || !gridClasses.includes(sourceClass)) return true;
        inGrid.set(gapCellKey(company.companyId, sourceClass), gap);
        return false;
      }),
    })),
  };
  return { inGrid, rest };
}
