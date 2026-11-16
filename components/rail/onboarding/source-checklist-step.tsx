"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CI_COVERAGE_STATE_LABELS,
  CI_MANIFEST_DECISIONS,
  CI_SOURCE_CLASS_HINTS,
  CI_SOURCE_CLASS_LABELS,
  CI_DECISION_LABELS as DECISION_LABELS,
  type CiCoverageState,
  type CiManifestDecision,
} from "../../../lib/competitive-intelligence/onboarding-vocabulary";
import type { CiCompanyCoverage } from "../../../lib/competitive-intelligence/coverage";
import { conventionalSourceUrls, siteLanguage } from "../../../lib/competitive-intelligence/site-structure";
import type { CiSourceClass } from "../../../lib/competitive-intelligence/types";
import { Button, Pill, type PillTone } from "../primitives";
import { SOURCE_HINTS_KEY } from "./own-company-step";

/** Pages step 1's lookup already saw on the company's domain: starting points for the scan. */
function readSourceHints(companyId: string): string[] {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(SOURCE_HINTS_KEY(companyId)) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.filter((value): value is string => typeof value === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

const stateTones: Record<CiCoverageState, PillTone> = {
  found: "success",
  needs_adapter: "warning",
  blocked: "danger",
  not_found: "neutral",
};

/** A person can supply a URL for any class the scan did not find usable and that is not already monitored. */
function manualAllowed(cell: { state: CiCoverageState; sourceIds: string[] }) {
  return cell.state !== "found" && cell.sourceIds.length === 0;
}

/**
 * Step 2 (and step 4 per company): the source-class checklist over the scan manifest.
 * Runs the existing initial scan, then lets the person choose Monitor / Collect once /
 * Ignore / Needs manual access per class. Decisions go to the manifest and the source register.
 */
export function SourceChecklistStep({
  company,
  coverage,
  scanStatus,
  homepageError,
  stepHref,
}: {
  /** Error code when the latest scan could not fetch the homepage and fell back to web search. */
  homepageError?: string | null;
  /** Where to stay after an action, so a refresh does not resume at a later step mid-task. */
  stepHref?: string;
  company: { id: string; name: string; scanState: string; websiteUrl?: string | null };
  coverage: CiCompanyCoverage | null;
  scanStatus: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualUrls, setManualUrls] = useState<Record<string, string>>({});

  async function post(key: string, endpoint: string, body: Record<string, unknown>, success: string) {
    setPending(key);
    setError(null);
    setNotice(null);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = (await response.json().catch(() => ({}))) as { error?: string; status?: string };
      if (!response.ok) throw new Error(result.error ?? "The action could not be completed.");
      // Whatever the scan collected is stored either way: show it.
      if (stepHref) router.replace(stepHref, { scroll: false });
      router.refresh();
      if (result.status === "failed") throw new Error(result.error ?? "The scan could not collect the website. Scan again, or add a URL for a class below.");
      // "unresolved" means the sources were collected but the AI profile analysis did not finish; the checklist does not need it.
      setNotice(result.status === "unresolved"
        ? "Sources found. The AI profile analysis did not finish, which does not affect this checklist; you can retry it later from the company page."
        : success);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The action could not be completed.");
    } finally {
      setPending(null);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  const scanned = Boolean(coverage?.scanned) || company.scanState === "active";
  /** Where a site in this language usually keeps a class: shown as the example in an empty URL field. */
  const example = (sourceClass: string) => {
    if (!company.websiteUrl) return null;
    try {
      const probe = sourceClass as Parameters<typeof conventionalSourceUrls>[2][number];
      return conventionalSourceUrls(company.websiteUrl, siteLanguage(company.websiteUrl), [probe], 1)[0]?.url ?? null;
    } catch {
      return null;
    }
  };
  const scanning = company.scanState === "scanning" || pending === "scan";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">
          {scanning
            ? `Scanning ${company.name}: homepage validation, source discovery, candidate qualification. This can take a minute or two.`
            : scanned
              ? homepageError
                ? `Latest scan: partial. The website refused the automated visit (${homepageError}), so results come from web search only. Add a URL for a class below, or connect a browser-based capture tool (Browserless or Firecrawl) in Settings and scan again.`
                : scanStatus === "unresolved"
                  ? "Latest scan: sources collected; the AI profile analysis did not finish (retry it from the company page). Choose what to do with each source class."
                  : `Latest scan: ${scanStatus?.replaceAll("_", " ") ?? "done"}. Choose what to do with each source class.`
              : `Scan ${company.name}'s public website to see which source classes exist.`}
        </p>
        <Button
          variant={scanned ? "outlined" : "filled"}
          disabled={Boolean(pending) || company.scanState === "scanning"}
          onClick={() => void post("scan", `/api/v1/competitive-intelligence/companies/${encodeURIComponent(company.id)}/profile-scans`, { trigger: scanned ? "manual" : "initial", seedUrls: readSourceHints(company.id) }, "Scan finished. The checklist below reflects what it found.")}
        >
          {scanning ? "Scanning…" : scanned ? "Scan again" : "Run source scan"}
        </Button>
      </div>
      <p className="text-xs text-ink-muted">Enable manual capture configures a URL; it does not schedule or start a capture. Collect once records a one-time decision, not a background schedule. Only regulator Background scan settings enable recurring checks; review them in Dataset → Regulators.</p>
      {coverage && scanned ? (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {coverage.cells.map((cell) => {
            const key = cell.sourceClass;
            const actionable = cell.state !== "not_found" || cell.sourceIds.length > 0;
            return (
              <li key={key} className="grid gap-2 px-3 py-3 md:grid-cols-[minmax(0,1.4fr)_auto_minmax(0,2fr)] md:items-center">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{CI_SOURCE_CLASS_LABELS[key as CiSourceClass]}</p>
                  <p className="text-xs text-ink-muted">{CI_SOURCE_CLASS_HINTS[key as CiSourceClass]}</p>
                  {cell.urls[0] ? <a href={cell.urls[0]} target="_blank" rel="noreferrer" className="block truncate text-xs text-brand-ink hover:underline">{cell.urls[0]}</a> : null}
                </div>
                <div><Pill tone={stateTones[cell.state]}>{CI_COVERAGE_STATE_LABELS[cell.state]}</Pill></div>
                {actionable ? (
                  <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={`Decision for ${CI_SOURCE_CLASS_LABELS[key as CiSourceClass]}`}>
                    {CI_MANIFEST_DECISIONS.map((decision: CiManifestDecision) => {
                      const active = cell.decision === decision;
                      return (
                        <button
                          key={decision}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-label={DECISION_LABELS[decision]}
                          disabled={Boolean(pending) || (decision === "monitor" && cell.state !== "found")}
                          title={decision === "monitor" && cell.state !== "found" ? "Only classes that were found can be monitored." : undefined}
                          onClick={() => void post(`${key}:${decision}`, `/api/v1/competitive-intelligence/companies/${encodeURIComponent(company.id)}/coverage`, { sourceClass: key, decision }, `${CI_SOURCE_CLASS_LABELS[key as CiSourceClass]}: ${DECISION_LABELS[decision]}.`)}
                          className={`rounded-full px-2.5 py-1 text-xs disabled:opacity-40 ${active ? `${cell.decided ? "bg-brand text-on-brand" : "bg-brand-tint text-brand-ink"} font-medium` : "bg-subtle text-ink-muted hover:text-ink"}`}
                        >
                          {pending === `${key}:${decision}` ? "Saving…" : DECISION_LABELS[decision]}
                        </button>
                      );
                    })}
                    {cell.decision === "needs_manual_access" ? (
                      <Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}?tab=sources#add-source`} className="ml-1 text-xs text-brand-ink hover:underline">How to add it manually</Link>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted">Not found, also not at the usual addresses for a site in this language. If you know where it is, add its URL.</p>
                )}
                {manualAllowed(cell) ? (
                  <form
                    className="flex items-center gap-1 md:col-span-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const url = (manualUrls[key] ?? "").trim();
                      if (url) void post(`${key}:url`, `/api/v1/competitive-intelligence/companies/${encodeURIComponent(company.id)}/coverage`, { sourceClass: key, decision: "monitor", url }, `${CI_SOURCE_CLASS_LABELS[key as CiSourceClass]}: monitoring ${url}.`);
                    }}
                  >
                    <input
                      type="url"
                      value={manualUrls[key] ?? ""}
                      onChange={(event) => setManualUrls((current) => ({ ...current, [key]: event.target.value }))}
                      placeholder={example(key) ? `e.g. ${example(key)}` : "https://… URL to monitor"}
                      aria-label={`URL to monitor for ${CI_SOURCE_CLASS_LABELS[key as CiSourceClass]}`}
                      className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink"
                    />
                    <Button variant="outlined" type="submit" disabled={Boolean(pending) || !(manualUrls[key] ?? "").trim()}>
                      {pending === `${key}:url` ? "Saving…" : "Monitor URL"}
                    </Button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {coverage && scanned ? <p className="text-xs text-ink-muted">A light highlight is the scanner&apos;s default; a solid one is your decision. Unavailable classes appear in the dossier&apos;s open gaps.</p> : null}
      {notice ? <p role="status" className="text-sm text-success">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
