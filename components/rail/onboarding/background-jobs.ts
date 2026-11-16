"use client";

/**
 * Onboarding background work. Adding a competitor is quick; scanning it takes a minute or
 * two, so scans run from this queue while the person moves on. The queue lives at module
 * scope: it survives client-side navigation between steps. Each scan is the normal
 * profile-scan request, so it also shows in the rail's activity indicator, and a company
 * whose scan did not finish stays "unscanned" and can be scanned again from Coverage.
 */

export interface BackgroundJob {
  companyId: string;
  name: string;
  state: "queued" | "scanning" | "finding_events" | "done" | "failed";
  error?: string;
}

const CONCURRENCY = 2;
const jobs = new Map<string, BackgroundJob>();
const listeners = new Set<() => void>();
let running = 0;
let snapshot: BackgroundJob[] = [];

function emit() {
  snapshot = [...jobs.values()];
  for (const listener of listeners) listener();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ci-operations-refresh"));
}

function update(companyId: string, patch: Partial<BackgroundJob>) {
  const job = jobs.get(companyId);
  if (!job) return;
  jobs.set(companyId, { ...job, ...patch });
  emit();
}

async function post(url: string, body: Record<string, unknown>) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true });
  const result = (await response.json().catch(() => ({}))) as { error?: string; status?: string };
  if (!response.ok) throw new Error(result.error ?? "The request failed.");
  return result;
}

async function run(job: BackgroundJob) {
  const base = `/api/v1/competitive-intelligence/companies/${encodeURIComponent(job.companyId)}`;
  try {
    update(job.companyId, { state: "scanning" });
    const scan = await post(`${base}/profile-scans`, { trigger: "initial" });
    if (scan.status === "failed") throw new Error(scan.error ?? "The website could not be collected.");
    // Dated events for the first timeline. A miss here never fails the scan.
    update(job.companyId, { state: "finding_events" });
    await post(`${base}/event-extraction`, {}).catch(() => undefined);
    update(job.companyId, { state: "done" });
  } catch (error) {
    update(job.companyId, { state: "failed", error: error instanceof Error ? error.message : "The scan did not finish." });
  }
}

function pump() {
  while (running < CONCURRENCY) {
    const next = [...jobs.values()].find((job) => job.state === "queued");
    if (!next) return;
    running += 1;
    // Marked before the await so the same job is never picked twice.
    jobs.set(next.companyId, { ...next, state: "scanning" });
    void run(next).finally(() => {
      running -= 1;
      pump();
    });
  }
}

export function enqueueCompanyScans(companies: Array<{ companyId: string; name: string }>) {
  for (const company of companies) {
    const existing = jobs.get(company.companyId);
    if (existing && existing.state !== "failed") continue;
    jobs.set(company.companyId, { ...company, state: "queued" });
  }
  emit();
  pump();
}

export function subscribeBackgroundJobs(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function backgroundJobsSnapshot() {
  return snapshot;
}

const EMPTY: BackgroundJob[] = [];
export function backgroundJobsServerSnapshot() {
  return EMPTY;
}
