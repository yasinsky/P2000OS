"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Pill, type PillTone } from "./primitives";
import { WorkingContextLink as Link } from "./working-context-link";

const BASE = "/api/v1/competitive-intelligence/discovery";
const LANE_PATH: Record<string, string> = { release_notes: "/release-notes", customer_cases: "/customer-cases", gated_downloads: "/gated-downloads" };
const LANE_LABEL: Record<string, string> = { release_notes: "Release notes", customer_cases: "Customer stories", gated_downloads: "Downloadable content" };
const STATE_LABEL: Record<string, string> = {
  proposed: "Looking", awaiting_confirm: "Waiting for you", monitoring: "Monitored", awaiting_manual: "Needs a sign-up", awaiting_file: "Waiting for the file",
  done: "Done", dismissed: "Left out", snoozed: "Snoozed", stale: "Out of date", failed: "Needs attention",
};
const COVERED = new Set(["monitoring", "done", "dismissed"]);
const WAITING = new Set(["awaiting_confirm", "awaiting_manual", "awaiting_file", "stale", "failed"]);
const tone = (state: string): PillTone => (state === "monitoring" || state === "done" ? "success" : state === "failed" ? "danger" : state === "dismissed" || state === "snoozed" ? "neutral" : "warning");

export interface CoverageCell { lane: string; state: string | null; workstreamId: string | null; dismissedReason: string | null; updatedAt: string | null; monitoredUrl: string | null; derived?: boolean }
export interface CoverageCompany { companyId: string; companyName: string; hasWebsite: boolean; lanes: CoverageCell[] }

async function post(path: string, body: unknown) {
  const response = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as { error?: string; workstream?: { id: string }; created?: boolean };
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed.");
  return data;
}

const date = (value: string | null) => (value ? value.slice(0, 10) : "");

/**
 * Where each company stands per content lane, and a way to decide each one. Undecided lanes can be searched,
 * or left out on purpose (the company does not publish it, or you do not want it); a lane left out counts as
 * decided and stays out until you reopen it. Starting a search costs requests, so it is always a click.
 */
export function DiscoveryCoverage({ rows, covered, total, heading = "Content discovery", inlineDecisions = false }: {
  rows: CoverageCompany[]; covered: number; total: number; heading?: string;
  /** The waiting cards are on this page: "Open" jumps to the card instead of leaving for the discovery page. */
  inlineDecisions?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, work: () => Promise<unknown>) {
    setBusy(key); setError(null);
    try { await work(); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request could not be completed."); }
    finally { setBusy(null); }
  }
  const find = (companyId: string, lane: string) => run(`${companyId}:${lane}`, () => post(LANE_PATH[lane]!, { companyId, origin: "on_demand" }));
  const leaveOut = (companyId: string, lane: string, reason: "excluded_by_user" | "not_published") => run(`${companyId}:${lane}`, async () => {
    const started = await post("/workstreams", { companyId, lane, origin: "on_demand" });
    await post(`/workstreams/${encodeURIComponent(started.workstream!.id)}`, { action: "dismiss", reason });
  });
  const reopen = (cell: CoverageCell, key: string) => run(key, () => post(`/workstreams/${encodeURIComponent(cell.workstreamId!)}`, { action: "reopen" }));

  const shown = rows.filter((row) => row.hasWebsite);
  if (!total) return null;
  return (
    <section aria-label={heading} className="rounded border border-line p-3 text-sm">
      <h3 className="font-medium">{heading}: {covered} of {total} company lanes decided</h3>
      <p className="mt-1 text-xs text-ink-muted">A lane counts once it is monitored, finished, or left out on purpose. Nothing starts by itself: each search costs requests, and a lane you leave out stays out until you reopen it.</p>
      <ul className="mt-3 grid gap-3">
        {shown.map((row) => (
          <li key={row.companyId} className="grid gap-2">
            <span className="font-medium">{row.companyName}</span>
            <ul className="grid gap-2 pl-3">
              {row.lanes.map((cell) => {
                const key = `${row.companyId}:${cell.lane}`;
                const undecided = cell.state === null || cell.state === "proposed" || cell.state === "snoozed" || cell.state === "failed";
                return (
                  <li key={cell.lane} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-lane={cell.lane}>
                    <span className="min-w-40 text-ink-muted">{LANE_LABEL[cell.lane]}</span>
                    {cell.state ? <Pill tone={tone(cell.state)}>{STATE_LABEL[cell.state] ?? cell.state}</Pill> : <Pill tone="neutral">Not started</Pill>}
                    {cell.state === "dismissed" ? <span className="text-xs text-ink-muted">{cell.dismissedReason === "not_published" ? "This company does not publish it." : "Left out by you."}{cell.updatedAt ? ` Since ${date(cell.updatedAt)}.` : ""}</span> : null}
                    {cell.state === "monitoring" && cell.monitoredUrl ? <a href={cell.monitoredUrl} target="_blank" rel="noreferrer" className="break-all text-xs text-brand-ink underline">{cell.monitoredUrl}</a> : null}
                    {cell.state === "monitoring" || cell.state === "done" ? <span className="text-xs text-ink-muted">{cell.updatedAt ? `Updated ${date(cell.updatedAt)}` : ""}</span> : null}
                    <span className="ml-auto flex flex-wrap items-center gap-2">
                      {undecided ? (
                        <>
                          <Button variant="outlined" disabled={busy !== null} onClick={() => void find(row.companyId, cell.lane)}>{busy === key ? "Working…" : cell.state === "failed" ? "Try again" : "Find"}</Button>
                          <Button variant="text" disabled={busy !== null} onClick={() => void leaveOut(row.companyId, cell.lane, "not_published")}>Does not publish this</Button>
                          <Button variant="text" disabled={busy !== null} onClick={() => void leaveOut(row.companyId, cell.lane, "excluded_by_user")}>Leave out</Button>
                        </>
                      ) : null}
                      {cell.state && WAITING.has(cell.state) ? (inlineDecisions && cell.workstreamId
                        ? <a href={`#workstream-${cell.workstreamId}`} className="text-brand-ink underline">Decide below</a>
                        : <Link prefetch={false} href={`/competitive-intelligence/discovery?company=${encodeURIComponent(row.companyId)}`} className="text-brand-ink underline">Open</Link>) : null}
                      {cell.lane === "customer_cases" && cell.state && (cell.state === "monitoring" || cell.state === "stale" || cell.state === "done") ? <Link prefetch={false} href={`/competitive-intelligence/customer-stories?company=${encodeURIComponent(row.companyId)}`} className="text-brand-ink underline">View stories</Link> : null}
                      {cell.derived ? <Link prefetch={false} href={`/competitive-intelligence/companies/${encodeURIComponent(row.companyId)}?tab=sources`} className="text-brand-ink underline">In your sources</Link> : null}
                      {!cell.derived && cell.state && COVERED.has(cell.state) && cell.state !== "dismissed" ? <Link prefetch={false} href={`/competitive-intelligence/discovery?company=${encodeURIComponent(row.companyId)}`} className="text-brand-ink underline">Details</Link> : null}
                      {cell.state === "dismissed" && cell.workstreamId ? <Button variant="outlined" disabled={busy !== null} onClick={() => void reopen(cell, key)}>{busy === key ? "Working…" : "Reopen"}</Button> : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
    </section>
  );
}
