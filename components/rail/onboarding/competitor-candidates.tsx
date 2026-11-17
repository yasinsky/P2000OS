"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { CI_COMPETITOR_VISIBLE_SUGGESTIONS, CI_DISCOVERY_METHOD_LABELS } from "../../../lib/competitive-intelligence/onboarding-vocabulary";
import type { CiCompetitorCandidate, CiDiscoveryDirection } from "../../../lib/competitive-intelligence/onboarding-repository";
import { CreateCompanyForm } from "../../competitive-intelligence-actions";
import { Modal } from "../interactive";
import { Button, Pill, type PillTone } from "../primitives";
import { backgroundJobsServerSnapshot, backgroundJobsSnapshot, enqueueCompanyScans, subscribeBackgroundJobs, type BackgroundJob } from "./background-jobs";

type DiscoverResult = {
  message: string;
  state: string;
  providerConfigured: boolean;
  queryCount: number;
  needsManualInput?: boolean;
  ranked?: boolean;
  unresolvedNames: Array<{ name: string; occurrences: number }>;
};

type BulkResult = {
  added: Array<{ candidateId: string; companyId: string; name: string }>;
  failed: Array<{ candidateId: string; name: string; error: string }>;
};

async function readError(response: Response, fallback: string) {
  try {
    return ((await response.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
}

function relevanceTone(score: number | null): PillTone {
  if (score == null) return "neutral";
  return score >= 80 ? "success" : score >= 60 ? "info" : "warning";
}

const JOB_LABELS: Record<BackgroundJob["state"], string> = {
  queued: "Waiting to scan",
  scanning: "Scanning website",
  finding_events: "Looking for dated events",
  done: "Scanned",
  failed: "Scan did not finish",
};

/**
 * Step 3: ranked suggestions as a checklist. Tick the ones that are right and add them in
 * one action; scans then run in the background. Not a competitor removes a suggestion,
 * counts as feedback for the ranking and reveals the next candidate. When nothing fits,
 * the person names the competitors they know and discovery looks for companies like them.
 */
export function CompetitorCandidates({
  candidates,
  ignored,
  direction,
  activeCompetitors,
  competitorLimit,
  searchConfigured,
  hasSelf,
  stepHref,
}: {
  stepHref?: string;
  candidates: CiCompetitorCandidate[];
  ignored: CiCompetitorCandidate[];
  direction: CiDiscoveryDirection | null;
  activeCompetitors: number;
  competitorLimit: number;
  searchConfigured: boolean;
  hasSelf: boolean;
}) {
  const router = useRouter();
  const jobs = useSyncExternalStore(subscribeBackgroundJobs, backgroundJobsSnapshot, backgroundJobsServerSnapshot);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [manual, setManual] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [seeds, setSeeds] = useState((direction?.seeds ?? []).join(", "));
  const slotsLeft = Math.max(0, competitorLimit - activeCompetitors);
  const atLimit = slotsLeft === 0;
  const visible = showAll ? candidates : candidates.slice(0, CI_COMPETITOR_VISIBLE_SUGGESTIONS);
  const chosen = visible.filter((candidate) => selected.has(candidate.id));
  const needsManualInput = hasSelf && (result?.needsManualInput || (!candidates.length && ignored.length > 0));
  const activeJobs = jobs.filter((job) => job.state !== "done");

  function refresh() {
    if (stepHref) router.replace(stepHref, { scroll: false });
    router.refresh();
  }

  async function request(key: string, url: string, body: Record<string, unknown>, fallback: string) {
    setPending(key);
    setError(null);
    setNotice(null);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await readError(response, fallback));
      return (await response.json()) as unknown;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback);
      return null;
    } finally {
      setPending(null);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  async function discover(withSeeds = false) {
    const seedList = seeds.split(/[\n,;]/).map((value) => value.trim()).filter(Boolean).slice(0, 5);
    const response = await request("discover", "/api/v1/competitive-intelligence/onboarding/discover", withSeeds ? { seeds: seedList } : {}, "Discovery could not run.");
    if (!response) return;
    setResult(response as DiscoverResult);
    setSelected(new Set());
    refresh();
  }

  async function addSelected() {
    const ids = chosen.map((candidate) => candidate.id).slice(0, slotsLeft);
    if (!ids.length) return;
    const response = (await request("bulk", "/api/v1/competitive-intelligence/onboarding/candidates", { candidateIds: ids }, "The selected competitors could not be added.")) as BulkResult | null;
    if (!response) return;
    // Scans run in the background: the next step does not wait for them.
    enqueueCompanyScans(response.added.map((item) => ({ companyId: item.companyId, name: item.name })));
    setSelected(new Set());
    if (response.added.length) setNotice(`${response.added.length} competitor${response.added.length === 1 ? "" : "s"} added. Scanning runs in the background; you can go to the next step.`);
    if (response.failed.length) setError(response.failed.map((item) => `${item.name}: ${item.error}`).join(" "));
    refresh();
  }

  async function decide(candidate: CiCompetitorCandidate, action: "ignore" | "restore") {
    const response = await request(`${candidate.id}:${action}`, `/api/v1/competitive-intelligence/onboarding/candidates/${encodeURIComponent(candidate.id)}`, { action }, "The candidate could not be updated.");
    if (!response) return;
    setSelected((current) => {
      const next = new Set(current);
      next.delete(candidate.id);
      return next;
    });
    if (action === "ignore") {
      const outcome = response as { remaining?: number; rescored?: number };
      setNotice(outcome.remaining
        ? `${candidate.name} removed. Your choice is used as feedback${outcome.rescored ? `: ${outcome.rescored} similar suggestion${outcome.rescored === 1 ? "" : "s"} moved down` : ""}.`
        : `${candidate.name} removed. No suggestions are left: name the competitors you know below.`);
    }
    refresh();
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const confident = visible.filter((candidate) => (candidate.relevanceScore ?? 0) >= 80).map((candidate) => candidate.id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink-muted">
          {activeCompetitors} of {competitorLimit} competitor slots in use.{" "}
          {searchConfigured
            ? "Discovery reads what your website says the product does, searches that product category on the web and on review sites (at most 8 searches), then ranks what it finds. Nothing is added until you choose it."
            : "No search provider is configured, so discovery only reads your own site's compare and alternative pages. Add competitors manually."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant={candidates.length ? "outlined" : "filled"} disabled={!hasSelf || Boolean(pending)} onClick={() => void discover()} title={hasSelf ? undefined : "Confirm your company first."}>
            {pending === "discover" ? "Discovering…" : candidates.length || ignored.length ? "Discover again" : "Discover competitors"}
          </Button>
          <Button variant="outlined" disabled={atLimit} onClick={() => setManual(true)}>Add manually</Button>
        </div>
      </div>
      {direction?.profile?.category ? (
        <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-ink-muted">
          Searching for competitors of: <span className="font-medium text-ink">{direction.profile.category}</span>
          {direction.profile.summary ? <> · {direction.profile.summary}</> : null}
          {direction.profile.audience ? <> · For {direction.profile.audience}</> : null}
          {direction.profile.source === "site_text" ? " (read from your website's own tagline)" : null}
          . If this is wrong, name a competitor below and run discovery again.
        </p>
      ) : null}
      {atLimit ? <p role="status" className="rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">The portfolio supports up to {competitorLimit} active competitors. Archive one in Dataset → Companies before adding another.</p> : null}
      {result ? (
        <div role="status" className="rounded-lg bg-subtle px-3 py-2 text-sm text-ink">
          {result.message}
          {result.ranked === false && result.providerConfigured ? <p className="mt-1 text-xs text-ink-muted">The AI ranking step was not available, so the order reflects how often and where each company was seen.</p> : null}
          {result.unresolvedNames.length ? (
            <p className="mt-1 text-xs text-ink-muted">Also mentioned, website not confirmed: {result.unresolvedNames.slice(0, 8).map((item) => item.name).join(", ")}. Use Add manually if one of them matters.</p>
          ) : null}
        </div>
      ) : null}
      {activeJobs.length || jobs.some((job) => job.state === "failed") ? (
        <ul aria-label="Background scans" className="space-y-1 rounded-lg border border-line px-3 py-2 text-xs">
          {jobs.map((job) => (
            <li key={job.companyId} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-ink">{job.name}</span>
              <span className={job.state === "failed" ? "text-danger" : job.state === "done" ? "text-success" : "text-ink-muted"}>
                {JOB_LABELS[job.state]}{job.state === "failed" && job.error ? `: ${job.error}` : job.state === "scanning" || job.state === "finding_events" ? "…" : ""}
                {job.state === "failed" ? <button type="button" className="ml-2 text-brand-ink hover:underline" onClick={() => enqueueCompanyScans([{ companyId: job.companyId, name: job.name }])}>Retry</button> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {candidates.length ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button type="button" className="text-brand-ink hover:underline" onClick={() => setSelected(new Set(visible.map((candidate) => candidate.id)))}>Select all</button>
              {confident.length ? <button type="button" className="text-brand-ink hover:underline" onClick={() => setSelected(new Set(confident))}>Select strong matches ({confident.length})</button> : null}
              {selected.size ? <button type="button" className="text-brand-ink hover:underline" onClick={() => setSelected(new Set())}>Clear</button> : null}
              <span className="text-ink-muted">{chosen.length} selected{chosen.length > slotsLeft ? ` · only ${slotsLeft} slot${slotsLeft === 1 ? "" : "s"} left` : ""}</span>
            </div>
            <Button disabled={Boolean(pending) || !chosen.length || atLimit} onClick={() => void addSelected()}>
              {pending === "bulk" ? "Adding…" : `Add ${chosen.length || ""} selected & scan in background`.replace("  ", " ")}
            </Button>
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {visible.map((candidate) => (
              <li key={candidate.id} className="px-3 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                    <input type="checkbox" className="mt-1 size-4 accent-brand" checked={selected.has(candidate.id)} onChange={() => toggle(candidate.id)} aria-label={`Select ${candidate.name}`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">
                        {candidate.name}{" "}
                        <a href={candidate.websiteUrl} target="_blank" rel="noreferrer" className="text-xs font-normal text-brand-ink hover:underline" onClick={(event) => event.stopPropagation()}>{candidate.normalizedDomain} ↗</a>
                      </span>
                      {candidate.relevanceReason ? <span className="mt-0.5 block text-xs text-ink">{candidate.relevanceReason}</span> : null}
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-muted">
                        {candidate.relevanceScore != null ? <Pill tone={relevanceTone(candidate.relevanceScore)}>{candidate.relevanceScore}% match</Pill> : null}
                        {candidate.methods.map((method) => <Pill key={method} tone={method === "ai_suggestion" ? "warning" : "info"}>{CI_DISCOVERY_METHOD_LABELS[method]}</Pill>)}
                        <span>seen {candidate.occurrenceCount} time{candidate.occurrenceCount === 1 ? "" : "s"}</span>
                        <button type="button" className="text-brand-ink hover:underline" aria-expanded={expanded === candidate.id} onClick={(event) => { event.preventDefault(); setExpanded(expanded === candidate.id ? null : candidate.id); }}>
                          {candidate.citations.length} source{candidate.citations.length === 1 ? "" : "s"}
                        </button>
                      </span>
                    </span>
                  </label>
                  <Button variant="text" disabled={Boolean(pending)} onClick={() => void decide(candidate, "ignore")}>
                    {pending === `${candidate.id}:ignore` ? "Removing…" : "Not a competitor"}
                  </Button>
                </div>
                {expanded === candidate.id ? (
                  <ul className="ml-7 mt-2 space-y-1 border-l-2 border-line pl-3 text-xs">
                    {candidate.citations.map((citation) => (
                      <li key={`${citation.url}:${citation.method}`}>
                        <a href={citation.url} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">{citation.title || citation.url}</a>
                        <span className="text-ink-muted"> · {CI_DISCOVERY_METHOD_LABELS[citation.method]}{citation.query ? ` · “${citation.query}”` : ""}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
          {candidates.length > CI_COMPETITOR_VISIBLE_SUGGESTIONS ? (
            <button type="button" className="text-xs text-brand-ink hover:underline" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show the best matches only" : `Show ${candidates.length - CI_COMPETITOR_VISIBLE_SUGGESTIONS} more, lower-ranked`}
            </button>
          ) : null}
        </>
      ) : (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
          {hasSelf
            ? ignored.length
              ? "No suggestions left. Name the competitors you know below, or add them manually."
              : "No suggestions waiting. Run discovery, or add competitors manually."
            : "Confirm your company in step 1 first; discovery searches for its competitors."}
        </p>
      )}
      {hasSelf ? (
        <form
          className={`space-y-2 rounded-lg px-3 py-3 ${needsManualInput ? "bg-brand-tint/60 ring-1 ring-line" : "border border-line"}`}
          onSubmit={(event) => {
            event.preventDefault();
            void discover(true);
          }}
        >
          <label htmlFor="competitor-seeds" className="block text-sm font-medium text-ink">
            {needsManualInput ? "Which competitors do you already know?" : "Know a competitor already? Use it as direction"}
          </label>
          <p className="text-xs text-ink-muted">Enter one to five names, separated by commas. Discovery searches for companies like them and treats them as the definition of your category. They are also offered in the list above.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="competitor-seeds"
              value={seeds}
              onChange={(event) => setSeeds(event.target.value)}
              placeholder="Try company name or official website address"
              className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
            />
            <Button type="submit" variant={needsManualInput ? "filled" : "outlined"} disabled={Boolean(pending) || !seeds.trim()}>
              {pending === "discover" ? "Discovering…" : "Find similar companies"}
            </Button>
          </div>
        </form>
      ) : null}
      {ignored.length ? (
        <div className="text-xs text-ink-muted">
          <button type="button" className="text-brand-ink hover:underline" aria-expanded={showDismissed} onClick={() => setShowDismissed(!showDismissed)}>
            {ignored.length} removed as not a competitor
          </button>
          {" "}· kept as feedback, so discovery does not offer them again.
          {showDismissed ? (
            <ul className="mt-2 space-y-1">
              {ignored.map((candidate) => (
                <li key={candidate.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-ink">{candidate.name}</span> <span>{candidate.normalizedDomain}</span>
                  <button type="button" className="text-brand-ink hover:underline" disabled={Boolean(pending)} onClick={() => void decide(candidate, "restore")}>
                    {pending === `${candidate.id}:restore` ? "Restoring…" : "Restore"}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {notice ? <p role="status" className="text-sm text-success">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Modal open={manual} onClose={() => setManual(false)} title="Add competitor">
        {manual ? <CreateCompanyForm defaultCategory="competitor" onCancel={() => setManual(false)} /> : null}
      </Modal>
    </div>
  );
}
