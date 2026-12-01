"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

const BASE = "/api/v1/competitive-intelligence/discovery";
const LANE_PATH: Record<string, string> = { release_notes: "/release-notes", gated_downloads: "/gated-downloads" };
const LANE_LABEL: Record<string, string> = { release_notes: "Release notes", gated_downloads: "Downloadable content" };
const STATE_LABEL: Record<string, string> = {
  proposed: "Looking", awaiting_confirm: "Waiting for you", monitoring: "Monitored", awaiting_manual: "Needs a sign-up", awaiting_file: "Waiting for the file",
  done: "Done", dismissed: "Left out", snoozed: "Snoozed", stale: "Out of date", failed: "Needs attention",
};
const COVERED = new Set(["monitoring", "done", "dismissed"]);

export interface CoverageCompany { companyId: string; companyName: string; hasWebsite: boolean; lanes: Array<{ lane: string; state: string | null }> }

/**
 * Where each company stands per lane, and what is still undecided. A lane that is monitored, done or left out on
 * purpose counts as covered. Starting a lane costs requests, so it is a click, never automatic.
 */
export function DiscoveryCoverage({ rows, covered, total }: { rows: CoverageCompany[]; covered: number; total: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(companyId: string, lane: string) {
    const key = `${companyId}:${lane}`;
    setBusy(key); setError(null);
    try {
      const response = await fetch(`${BASE}${LANE_PATH[lane]}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId, origin: "on_demand" }) });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The search could not be completed.");
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "The search could not be completed."); }
    finally { setBusy(null); }
  }

  if (!total) return null;
  const open = covered < total;
  return (
    <details open={open} className="rounded border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">Baseline coverage: {covered} of {total} company lanes decided</summary>
      <p className="mt-2 text-xs text-ink-muted">A lane counts once it is monitored, finished, or left out on purpose. Nothing starts by itself: each search costs requests.</p>
      <ul className="mt-3 grid gap-2">
        {rows.filter((row) => row.hasWebsite).map((row) => (
          <li key={row.companyId} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="min-w-40 font-medium">{row.companyName}</span>
            {row.lanes.map((cell) => {
              const key = `${row.companyId}:${cell.lane}`;
              const done = cell.state !== null && COVERED.has(cell.state);
              return (
                <span key={cell.lane} className="flex items-center gap-2">
                  <span className="text-ink-muted">{LANE_LABEL[cell.lane]}:</span>
                  {cell.state === null || cell.state === "proposed" || cell.state === "snoozed" || cell.state === "failed"
                    ? <Button variant="outlined" disabled={busy !== null} onClick={() => void start(row.companyId, cell.lane)}>{busy === key ? "Looking…" : cell.state === "failed" ? "Try again" : "Find"}</Button>
                    : <span className={done ? "text-success" : "text-warning"}>{STATE_LABEL[cell.state] ?? cell.state}</span>}
                </span>
              );
            })}
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="mt-2 text-danger">{error}</p> : null}
    </details>
  );
}
