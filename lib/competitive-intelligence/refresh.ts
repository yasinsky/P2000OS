import { readMonthlyCap } from "../monthly-cap";
import { isLinkedInCompanyUrl } from "./linkedin-snippets";
import type { SourceRegisterRow } from "./source-register";
import type { CiSourceClass } from "./types";

/**
 * The recurring half of the Library: release notes, news, blogs, LinkedIn, events and
 * careers refresh weekly, profile pages are collected once. Discovered candidates on a
 * company's own domain are adopted automatically, one per class, unless a person ignored
 * them. Nothing runs without a monthly spend cap.
 */

export const RECURRING_SOURCE_CLASSES: readonly CiSourceClass[] = ["release_notes", "newsroom", "blog", "linkedin", "event_website", "careers"];
export const REFRESH_SOURCES_PER_RUN = 10;

export interface AdoptableSource {
  companyId: string;
  url: string;
  sourceClass: CiSourceClass;
}

const SECTION_SEGMENT: Partial<Record<CiSourceClass, RegExp>> = {
  release_notes: /^(?:release-?notes|releases|changelog|whats-?new|product-updates?)$/,
  newsroom: /^(?:news|newsroom|press|press-news|company-news|press-releases|news-releases|media-cent(?:re|er))$/,
  blog: /^(?:blog|articles)$/,
  event_website: /^(?:events?|webinars?|conferences?)$/,
  careers: /^(?:careers?|jobs|vacancies|join-us)$/,
};

/** Cuts a page URL back to its section ("/news/tag/x" to "/news"). Null when no section can be named. */
export function sectionRootOf(url: string, sourceClass: CiSourceClass): string | null {
  if (sourceClass === "linkedin") return isLinkedInCompanyUrl(url) ? url : null;
  const pattern = SECTION_SEGMENT[sourceClass];
  if (!pattern) return null;
  const parsed = new URL(url);
  const segments = parsed.pathname.split("/").filter(Boolean);
  const index = segments.findIndex((segment) => pattern.test(segment.toLowerCase()));
  if (index >= 0) return `${parsed.origin}/${segments.slice(0, index + 1).join("/")}`;
  // A newsroom.example.com style host is itself the section.
  return !segments.length && pattern.test(parsed.hostname.split(".")[0]) ? `${parsed.origin}/` : null;
}

/** One section root per company and class, competitors only: regulators keep their own cadence. */
export function pickRecurringSources(rows: SourceRegisterRow[], competitorIds: ReadonlySet<string>): AdoptableSource[] {
  const covered = new Set(rows.filter((row) => row.kind === "source" && row.monitoringState !== "ignore").map((row) => `${row.companyId}|${row.sourceClass}`));
  const best = new Map<string, AdoptableSource>();
  for (const row of rows) {
    if (row.kind !== "candidate" || row.ownership !== "official" || row.companyStatus !== "active" || !competitorIds.has(row.companyId)) continue;
    if (!RECURRING_SOURCE_CLASSES.includes(row.sourceClass)) continue;
    if (row.monitoringState === "ignore" || row.monitoringState === "blocked") continue;
    // Most history comes from search citations, stored as indexed_only: readable, just not collected yet.
    if (row.accessMode !== "collectable" && row.accessMode !== "indexed_only" && !isLinkedInCompanyUrl(row.url)) continue;
    const key = `${row.companyId}|${row.sourceClass}`;
    if (covered.has(key)) continue;
    const root = sectionRootOf(row.url, row.sourceClass);
    const current = best.get(key);
    if (root && (!current || root.length < current.url.length)) best.set(key, { companyId: row.companyId, url: root, sourceClass: row.sourceClass });
  }
  return [...best.values()];
}

export interface RefreshDependencies {
  db: D1Database;
  loadRegister(): Promise<SourceRegisterRow[]>;
  listCompetitorIds(): Promise<string[]>;
  adoptSource(source: AdoptableSource): Promise<unknown>;
  scanDueSources(limit: number): Promise<Array<{ status: string }>>;
}

export type RefreshResult =
  | { status: "skipped"; reason: "no_cap" | "cap_reached" }
  | { status: "completed"; adopted: number; checked: number; captured: number };

export async function refreshCompetitorSources(deps: RefreshDependencies, now = new Date()): Promise<RefreshResult> {
  const cap = await readMonthlyCap(deps.db, now);
  if (cap.capUsd == null) return { status: "skipped", reason: "no_cap" };
  if (cap.exceeded) return { status: "skipped", reason: "cap_reached" };
  const adoptable = pickRecurringSources(await deps.loadRegister(), new Set(await deps.listCompetitorIds()));
  // One unusable URL must not cost the rest of the run.
  const adopted = await Promise.allSettled(adoptable.map((source) => deps.adoptSource(source)));
  const results = await deps.scanDueSources(REFRESH_SOURCES_PER_RUN);
  return { status: "completed", adopted: adopted.filter((item) => item.status === "fulfilled").length, checked: results.length, captured: results.filter((result) => result.status === "captured").length };
}
