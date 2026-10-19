"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CI_DISCOVERY_METHOD_LABELS } from "../../../lib/competitive-intelligence/onboarding-vocabulary";
import type { CiCompetitorCandidate } from "../../../lib/competitive-intelligence/onboarding-repository";
import { CreateCompanyForm } from "../../competitive-intelligence-actions";
import { Modal } from "../interactive";
import { Button, Pill } from "../primitives";

type DiscoverResult = {
  message: string;
  state: string;
  providerConfigured: boolean;
  queryCount: number;
  unresolvedNames: Array<{ name: string; occurrences: number }>;
};

async function readError(response: Response, fallback: string) {
  try {
    return ((await response.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Step 3: discovery suggestions with method, corroboration and citations. Add runs
 * the normal create + Add & scan path; Ignore keeps the candidate as feedback.
 * Manual add is always available, and is the only path without a search provider.
 */
export function CompetitorCandidates({
  candidates,
  ignored,
  activeCompetitors,
  competitorLimit,
  searchConfigured,
  hasSelf,
  stepHref,
}: {
  stepHref?: string;
  candidates: CiCompetitorCandidate[];
  ignored: CiCompetitorCandidate[];
  activeCompetitors: number;
  competitorLimit: number;
  searchConfigured: boolean;
  hasSelf: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [manual, setManual] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const atLimit = activeCompetitors >= competitorLimit;

  async function discover() {
    setPending("discover");
    setError(null);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    try {
      const response = await fetch("/api/v1/competitive-intelligence/onboarding/discover", { method: "POST" });
      if (!response.ok) throw new Error(await readError(response, "Discovery could not run."));
      setResult((await response.json()) as DiscoverResult);
      if (stepHref) router.replace(stepHref, { scroll: false });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Discovery could not run.");
    } finally {
      setPending(null);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  async function decide(candidate: CiCompetitorCandidate, body: Record<string, unknown>) {
    setPending(`${candidate.id}:${String(body.action)}`);
    setError(null);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/onboarding/candidates/${encodeURIComponent(candidate.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await readError(response, "The candidate could not be updated."));
      if (stepHref) router.replace(stepHref, { scroll: false });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The candidate could not be updated.");
    } finally {
      setPending(null);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted">
          {activeCompetitors} of {competitorLimit} competitor slots in use.{" "}
          {searchConfigured
            ? "Discovery runs at most 8 searches (review sites, comparison pages) plus your own site's compare pages. Nothing is added until you press Add."
            : "No search provider is configured, so discovery only reads your own site's compare and alternative pages. Add competitors manually."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!hasSelf || Boolean(pending)} onClick={() => void discover()} title={hasSelf ? undefined : "Confirm your company first."}>
            {pending === "discover" ? "Discovering…" : candidates.length ? "Discover again" : "Discover competitors"}
          </Button>
          <Button variant="outlined" disabled={atLimit} onClick={() => setManual(true)}>Add manually</Button>
        </div>
      </div>
      {atLimit ? <p role="status" className="rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">The portfolio supports up to {competitorLimit} active competitors. Archive one in Dataset → Companies before adding another.</p> : null}
      {result ? (
        <div role="status" className="rounded-lg bg-subtle px-3 py-2 text-sm text-ink">
          {result.message}
          {result.unresolvedNames.length ? (
            <p className="mt-1 text-xs text-ink-muted">Also mentioned, website not confirmed: {result.unresolvedNames.slice(0, 8).map((item) => item.name).join(", ")}. Use Add manually if one of them matters.</p>
          ) : null}
        </div>
      ) : null}
      {candidates.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {candidates.map((candidate) => (
            <li key={candidate.id} className="px-3 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{candidate.name} <a href={candidate.websiteUrl} target="_blank" rel="noreferrer" className="text-xs font-normal text-brand-ink hover:underline">{candidate.normalizedDomain} ↗</a></p>
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-muted">
                    {candidate.methods.map((method) => <Pill key={method} tone="info">{CI_DISCOVERY_METHOD_LABELS[method]}</Pill>)}
                    <span>Found by {candidate.corroboration} method{candidate.corroboration === 1 ? "" : "s"} · seen {candidate.occurrenceCount} time{candidate.occurrenceCount === 1 ? "" : "s"}</span>
                    <button type="button" className="text-brand-ink hover:underline" aria-expanded={expanded === candidate.id} onClick={() => setExpanded(expanded === candidate.id ? null : candidate.id)}>
                      {candidate.citations.length} source{candidate.citations.length === 1 ? "" : "s"}
                    </button>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={Boolean(pending) || atLimit} onClick={() => void decide(candidate, { action: "add", scan: true })}>
                    {pending === `${candidate.id}:add` ? "Adding & scanning…" : "Add & scan"}
                  </Button>
                  <Button variant="text" disabled={Boolean(pending)} onClick={() => void decide(candidate, { action: "ignore" })}>
                    {pending === `${candidate.id}:ignore` ? "Ignoring…" : "Ignore"}
                  </Button>
                </div>
              </div>
              {expanded === candidate.id ? (
                <ul className="mt-2 space-y-1 border-l-2 border-line pl-3 text-xs">
                  {candidate.citations.map((citation) => (
                    <li key={citation.url}>
                      <a href={citation.url} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">{citation.title || citation.url}</a>
                      <span className="text-ink-muted"> · {CI_DISCOVERY_METHOD_LABELS[citation.method]}{citation.query ? ` · “${citation.query}”` : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
          {hasSelf ? "No suggestions waiting. Run discovery, or add competitors manually." : "Confirm your company in step 1 first; discovery searches for its competitors."}
        </p>
      )}
      {ignored.length ? <p className="text-xs text-ink-muted">Ignored and kept as discovery feedback: {ignored.map((candidate) => candidate.name).join(", ")}.</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Modal open={manual} onClose={() => setManual(false)} title="Add competitor">
        {manual ? <CreateCompanyForm defaultCategory="competitor" onCancel={() => setManual(false)} /> : null}
      </Modal>
    </div>
  );
}
