"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PositioningState } from "../../lib/competitive-intelligence/positioning-service";
import { CI_REJECTION_REASONS } from "../../lib/competitive-intelligence/types";
import { Button, Pill } from "./primitives";

const BASE = "/api/v1/competitive-intelligence/positioning";
const selectClass = "w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-sm text-ink";

async function call(url: string, method: "POST" | "PUT", body?: Record<string, unknown>): Promise<{ error: string | null; data: Record<string, unknown> | null }> {
  try {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return response.ok ? { error: null, data } : { error: typeof data?.error === "string" ? data.error : "Something went wrong.", data };
  } catch {
    return { error: "Something went wrong.", data: null };
  }
}

const confidenceWord = (value: number) => (value >= 70 ? "High" : value >= 40 ? "Medium" : "Low");

/**
 * Axis choice and suggested positions under the positioning map. Suggestions come from a
 * model reading one company's accepted signals; nothing is placed until a person accepts.
 */
export function PositioningPanel({ state }: { state: PositioningState }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const options = [
    ...state.axes.filter((axis) => axis.kind === "default"),
    ...state.candidates.candidates.map((candidate) => candidate.def),
    ...state.axes.filter((axis) => axis.kind === "candidate" && !state.candidates.candidates.some((candidate) => candidate.def.slug === axis.slug)),
  ];
  const [xSlug, setXSlug] = useState(state.selection.x?.slug ?? "breadth_of_offering");
  const [ySlug, setYSlug] = useState(state.selection.y?.slug ?? "target_buyer_weight");
  const selected = state.selection.x && state.selection.y;
  const labelOf = (slug: string) => options.find((axis) => axis.slug === slug)?.label ?? slug;

  async function run(action: () => Promise<{ error: string | null; data: Record<string, unknown> | null }>, done?: (data: Record<string, unknown> | null) => string) {
    setBusy(true);
    const result = await action();
    setBusy(false);
    setMessage(result.error ?? done?.(result.data) ?? null);
    if (!result.error) router.refresh();
  }

  const reviewable = state.companies.filter((company) => company.proposals.some((proposal) => proposal.state === "proposed"));
  const unscored = state.companies.filter((company) => selected && !company.proposals.some((proposal) => proposal.state === "proposed") && company.axes.some((axis) => !axis.scorable));

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs text-ink-muted">Horizontal
          <select value={xSlug} onChange={(event) => setXSlug(event.target.value)} className={selectClass}>{options.map((axis) => <option key={axis.slug} value={axis.slug}>{axis.label}</option>)}</select>
        </label>
        <label className="min-w-0 flex-1 text-xs text-ink-muted">Vertical
          <select value={ySlug} onChange={(event) => setYSlug(event.target.value)} className={selectClass}>{options.map((axis) => <option key={axis.slug} value={axis.slug}>{axis.label}</option>)}</select>
        </label>
        <Button variant="outlined" disabled={busy || xSlug === ySlug} onClick={() => void run(() => call(BASE, "PUT", { xSlug, ySlug }), () => "Axes saved.")}>Use axes</Button>
      </div>
      {state.candidates.status === "insufficient" ? (
        <p className="text-xs text-ink-muted">Topic axes are suggested once there is enough accepted signal material. {state.candidates.missing.join(" ")}</p>
      ) : state.candidates.candidates.length ? (
        <p className="text-xs text-ink-muted">Suggested topic axes: {state.candidates.candidates.map((candidate) => `${candidate.def.label} (${candidate.companyCount} companies, ${candidate.signalCount} signals, ${candidate.minSignals} to ${candidate.maxSignals} each)`).join("; ")}.</p>
      ) : <p className="text-xs text-ink-muted">No topic stands out yet: no topic has two or more signals at three companies with a clear difference in emphasis.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !selected} onClick={() => void run(() => call(`${BASE}/suggest`, "POST"), (data) => data?.status === "unresolved" ? `No suggestion: ${String(data.reason)}` : `${Number(data?.proposed ?? 0)} position${Number(data?.proposed ?? 0) === 1 ? "" : "s"} proposed.`)}>
          {busy ? "Working…" : "Suggest positions"}
        </Button>
        {!selected ? <span className="text-xs text-ink-muted">Choose and save two axes first.</span> : <Pill tone="info">{state.selection.x!.label} × {state.selection.y!.label}</Pill>}
      </div>
      {message ? <p role="status" className="text-xs text-ink-muted">{message}</p> : null}
      {reviewable.length ? (
        <ul className="space-y-2">
          {reviewable.map((company) => {
            const proposals = company.proposals.filter((proposal) => proposal.state === "proposed");
            const complete = proposals.length === 2;
            return (
              <li key={company.id} className="rounded-lg border border-line p-3">
                <p className="text-sm font-medium text-ink">{company.name}{company.isSelf ? " (you)" : ""}</p>
                {proposals.map((proposal) => (
                  <div key={proposal.id} className="mt-2 text-xs">
                    <p className="text-ink"><strong className="font-medium">{labelOf(proposal.axisSlug)}: {proposal.score}</strong> · {confidenceWord(proposal.confidence)} confidence{proposal.stale ? " · " : ""}{proposal.stale ? <Pill tone="warning">Stale: signals changed</Pill> : null}</p>
                    <p className="text-ink-muted">{proposal.rationale}</p>
                    {(["self", "third"] as const).map((kind) => {
                      const items = proposal.signals.filter((signal) => (kind === "self" ? signal.claimType === 2 : signal.claimType === 3));
                      return items.length ? (
                        <p key={kind} className="mt-0.5 text-ink-muted"><span className="font-medium text-ink">{kind === "self" ? "Says about itself" : "Others report"}:</span> {items.map((signal) => `“${signal.statement}”`).join(" · ")}</p>
                      ) : null;
                    })}
                  </div>
                ))}
                {rejecting === company.id ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select aria-label="Rejection reason" value={reason} onChange={(event) => setReason(event.target.value)} className={`${selectClass} max-w-56`}>
                      <option value="">Reason…</option>
                      {CI_REJECTION_REASONS.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
                    </select>
                    <Button disabled={busy || !reason} onClick={() => void run(() => call(`${BASE}/companies/${company.id}/decision`, "POST", { decision: "reject", reasonCode: reason }), () => { setRejecting(null); return "Suggestion rejected."; })}>Reject</Button>
                    <Button variant="text" onClick={() => setRejecting(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button disabled={busy || !complete} onClick={() => void run(() => call(`${BASE}/companies/${company.id}/decision`, "POST", { decision: "accept" }), () => "Placed on the map.")}>Accept</Button>
                    <Button variant="text" onClick={() => { setReason(""); setRejecting(company.id); }}>Reject</Button>
                    {!complete ? <span className="text-xs text-ink-muted">Only one axis was suggested. Place this company by hand, then reject the suggestion.</span> : <span className="text-xs text-ink-muted">To change it, drag the dashed dot on the map.</span>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {unscored.length ? (
        <p className="text-xs text-ink-muted">
          Not enough evidence: {unscored.map((company) => `${company.name} (${company.axes.find((axis) => !axis.scorable)?.reason ?? "too few signals"})`).join("; ")}
        </p>
      ) : null}
      <p className="text-[11px] text-ink-muted">Suggestions use accepted signals only: what a company says about itself and what others report. Nothing is placed until you accept.</p>
    </div>
  );
}
