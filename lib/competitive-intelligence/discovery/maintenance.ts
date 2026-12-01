import { addDays, isCovered, manualStepIsStale, type DiscoveryLane } from "./lifecycle";
import type { D1DiscoveryRepository, DiscoveryWorkstream } from "./repository";

/**
 * Daily upkeep of discovery workstreams, run by the cron. Most of it is cheap and local: snoozes that ran
 * out come back, a manual step left waiting a month is flagged once, a monitored source that was turned off is
 * flagged. The only work that costs requests is the monthly look for new downloads, and it is bounded: a few
 * companies per run, only for lanes already finished, and quiet unless something new is worth a decision.
 * A lane the person left out is never touched.
 */

export const RECHECK_INTERVAL_DAYS = 30;
/** New-download looks per workspace per run. A month's worth spreads over the days. */
export const MAX_RECHECKS_PER_RUN = 2;

export interface MaintenanceDeps {
  repository: D1DiscoveryRepository;
  now: () => string;
  /** The monitored source behind a release-notes workstream; null when it no longer exists. */
  sourceState: (sourceId: string) => Promise<{ enabled: boolean; monitoringState: string } | null>;
  /** Looks for new downloads for a finished workstream. Resolves with how many new candidates were proposed. */
  recheckDownloads: (workstream: DiscoveryWorkstream) => Promise<{ proposed: number }>;
  /** Captures the next batch of stories from a monitored customer-stories directory. Optional: without it nothing is collected. */
  collectStories?: (workstream: DiscoveryWorkstream) => Promise<{ captured: number }>;
}

export interface MaintenanceSummary { woken: number; staleManual: number; staleSource: number; rechecked: number; proposed: number; collected: number; errors: number }

/** Why a monitored release-notes workstream no longer counts as monitored; null when it still does. */
export async function sourceProblem(deps: Pick<MaintenanceDeps, "sourceState">, workstream: DiscoveryWorkstream): Promise<string | null> {
  const sourceId = (workstream.chosen[0] as { sourceId?: string } | undefined)?.sourceId;
  if (!sourceId) return null;
  const source = await deps.sourceState(sourceId);
  if (!source) return "The monitored source was removed.";
  if (!source.enabled || source.monitoringState !== "monitor") return "The monitored source was turned off.";
  return null;
}

/** Finished downloads lanes that have not been looked at for a month, oldest look first. */
export function dueForRecheck(workstreams: readonly DiscoveryWorkstream[], lastLook: ReadonlyMap<string, string | null>, now: string): DiscoveryWorkstream[] {
  const cutoff = addDays(now, -RECHECK_INTERVAL_DAYS);
  return workstreams
    .filter((item) => item.lane === "gated_downloads" && item.state === "done")
    .filter((item) => (lastLook.get(item.id) ?? item.updatedAt) <= cutoff)
    .sort((a, b) => (lastLook.get(a.id) ?? a.updatedAt).localeCompare(lastLook.get(b.id) ?? b.updatedAt));
}

export async function runMaintenance(deps: MaintenanceDeps): Promise<MaintenanceSummary> {
  const summary: MaintenanceSummary = { woken: 0, staleManual: 0, staleSource: 0, rechecked: 0, proposed: 0, collected: 0, errors: 0 };
  if (!(await deps.repository.ready())) return summary;
  const now = deps.now();
  summary.woken = (await deps.repository.wakeSnoozed(now)).length;

  const all = await deps.repository.list({});
  for (const item of all) {
    try {
      if (manualStepIsStale(item.state, item.updatedAt, now)) {
        await deps.repository.transition(item.id, "mark_stale", { now, detail: { reason: "No file arrived for 30 days." } });
        summary.staleManual += 1;
      } else if ((item.lane === "release_notes" || item.lane === "customer_cases") && item.state === "monitoring") {
        const problem = await sourceProblem(deps, item);
        if (problem) { await deps.repository.transition(item.id, "mark_stale", { now, detail: { reason: problem } }); summary.staleSource += 1; }
      }
    } catch (error) {
      summary.errors += 1;
      console.error("discovery_maintenance_failed", item.id, error instanceof Error ? error.message : error);
    }
  }

  const finished = all.filter((item) => item.lane === "gated_downloads" && item.state === "done");
  const lastLook = new Map<string, string | null>();
  for (const item of finished) lastLook.set(item.id, await deps.repository.lastEventAt(item.id, ["monthly_checked", "propose"]));
  for (const item of dueForRecheck(finished, lastLook, now).slice(0, MAX_RECHECKS_PER_RUN)) {
    try {
      const result = await deps.recheckDownloads(item);
      summary.rechecked += 1;
      summary.proposed += result.proposed;
    } catch (error) {
      summary.errors += 1;
      console.error("discovery_recheck_failed", item.id, error instanceof Error ? error.message : error);
    }
  }

  if (deps.collectStories) {
    const monitored = (await deps.repository.list({ states: ["monitoring"] })).filter((item) => item.lane === "customer_cases");
    const lastCollect = new Map<string, string | null>();
    for (const item of monitored) lastCollect.set(item.id, await deps.repository.lastEventAt(item.id, ["stories_collected"]));
    const cutoff = addDays(now, -RECHECK_INTERVAL_DAYS);
    const due = monitored.filter((item) => (lastCollect.get(item.id) ?? item.updatedAt) <= cutoff)
      .sort((a, b) => (lastCollect.get(a.id) ?? a.updatedAt).localeCompare(lastCollect.get(b.id) ?? b.updatedAt))
      .slice(0, MAX_RECHECKS_PER_RUN);
    for (const item of due) {
      try {
        const result = await deps.collectStories(item);
        await deps.repository.annotate(item.id, { kind: "stories_collected", now, detail: { captured: result.captured } });
        summary.collected += result.captured;
      } catch (error) {
        summary.errors += 1;
        console.error("discovery_collect_failed", item.id, error instanceof Error ? error.message : error);
      }
    }
  }
  return summary;
}

/** Lanes a person can start today: the ones that have a finder. */
export const STARTABLE_LANES: readonly DiscoveryLane[] = ["release_notes", "customer_cases", "gated_downloads"];

export interface CoverageCell {
  lane: DiscoveryLane;
  state: DiscoveryWorkstream["state"] | null;
  workstreamId: string | null;
  dismissedReason: DiscoveryWorkstream["dismissedReason"];
  /** When the workstream last changed. */
  updatedAt: string | null;
  /** The address being watched, for a monitored release-notes lane. */
  monitoredUrl: string | null;
  /** True when the lane counts as monitored because the company already has that source, with no workstream behind it. */
  derived: boolean;
}

export interface CoverageRow { companyId: string; companyName: string; hasWebsite: boolean; lanes: CoverageCell[] }

/** One row per company with each startable lane's state, null when nothing was ever started. */
export function coverageRows(
  companies: ReadonlyArray<{ id: string; name: string; hasWebsite: boolean }>,
  workstreams: readonly DiscoveryWorkstream[],
  /** A company's monitored release-notes source found before discovery existed, by company id. It counts as the lane being covered. */
  existingReleaseNotes: ReadonlyMap<string, { url: string; updatedAt: string }> = new Map(),
): CoverageRow[] {
  return companies.map((company) => ({
    companyId: company.id, companyName: company.name, hasWebsite: company.hasWebsite,
    lanes: STARTABLE_LANES.map((lane): CoverageCell => {
      const found = workstreams.find((item) => item.companyId === company.id && item.lane === lane);
      const existing = lane === "release_notes" && (!found || found.state === "proposed") ? existingReleaseNotes.get(company.id) : undefined;
      if (existing) return { lane, state: "monitoring", workstreamId: found?.id ?? null, dismissedReason: null, updatedAt: existing.updatedAt, monitoredUrl: existing.url, derived: true };
      return {
        lane, state: found?.state ?? null, workstreamId: found?.id ?? null, dismissedReason: found?.dismissedReason ?? null,
        updatedAt: found?.updatedAt ?? null,
        monitoredUrl: found?.state === "monitoring" ? ((found.chosen[0] as { url?: string } | undefined)?.url ?? null) : null,
        derived: false,
      };
    }),
  }));
}

/** How many company lanes have a decision (monitored, finished or left out on purpose), out of all of them. */
export function coverageSummary(rows: readonly CoverageRow[]) {
  const cells = rows.flatMap((row) => (row.hasWebsite ? row.lanes : []));
  return { covered: cells.filter((cell) => cell.state !== null && isCovered(cell.state)).length, total: cells.length };
}
