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

/** The shortest own-domain URL per company and class is the section root, not one article. */
export function pickRecurringSources(rows: SourceRegisterRow[]): AdoptableSource[] {
  const covered = new Set(rows.filter((row) => row.kind === "source").map((row) => `${row.companyId}|${row.sourceClass}`));
  const best = new Map<string, AdoptableSource>();
  for (const row of rows) {
    if (row.kind !== "candidate" || row.ownership !== "official" || row.companyStatus !== "active") continue;
    if (!RECURRING_SOURCE_CLASSES.includes(row.sourceClass)) continue;
    if (row.monitoringState === "ignore" || row.monitoringState === "blocked") continue;
    // Most history comes from search citations, stored as indexed_only: readable, just not collected yet.
    if (row.accessMode !== "collectable" && row.accessMode !== "indexed_only" && !isLinkedInCompanyUrl(row.url)) continue;
    const key = `${row.companyId}|${row.sourceClass}`;
    if (covered.has(key)) continue;
    const current = best.get(key);
    if (!current || row.url.length < current.url.length) best.set(key, { companyId: row.companyId, url: row.url, sourceClass: row.sourceClass });
  }
  return [...best.values()];
}

export interface RefreshDependencies {
  db: D1Database;
  loadRegister(): Promise<SourceRegisterRow[]>;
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
  const adoptable = pickRecurringSources(await deps.loadRegister());
  for (const source of adoptable) await deps.adoptSource(source);
  const results = await deps.scanDueSources(REFRESH_SOURCES_PER_RUN);
  return { status: "completed", adopted: adoptable.length, checked: results.length, captured: results.filter((result) => result.status === "captured").length };
}
