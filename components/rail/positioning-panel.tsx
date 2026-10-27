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
export type PositioningMutation = { busy: boolean; locked: { current: boolean }; start: () => boolean; end: () => void };

/**
 * Axis choice and suggested positions under the positioning map. Suggestions come from a
 * model reading one company's accepted signals; nothing is placed until a person accepts.
 */
export function PositioningPanel({ state, mutation }: { state: PositioningState; mutation: PositioningMutation }) {
  const router = useRouter();
  const busy = mutation.busy;
  const [message, setMessage] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const [adjustX, setAdjustX] = useState("50");
  const [adjustY, setAdjustY] = useState("50");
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
    if (!mutation.start()) return;
    const result = await action();
    mutation.end();
    setMessage(result.error ?? done?.(result.data) ?? null);
    if (!result.error) router.refresh();
  }

  const reviewable = state.companies.filter((company) => company.proposals.some((proposal) => proposal.state === "proposed"));
  const unscored = state.companies.filter((company) => selected && !company.proposals.some((proposal) => proposal.state === "proposed") && company.axes.some((axis) => !axis.scorable));

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      <p className="text-xs text-ink-muted">Assessment, suggestions and review cover only the {state.companies.length} displayed active competitor{state.companies.length === 1 ? "" : "s"}: {state.companies.map((company) => company.name).join(", ") || "none"}. Axis choice is workspace-wide. Changing axes clears all placements and pending suggestions, including companies outside this scope; returning to old axes will not restore them.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs text-ink-muted">Horizontal
          <select value={xSlug} onChange={(event) => setXSlug(event.target.value)} className={selectClass}>{options.map((axis) => <option key={axis.slug} value={axis.slug}>{axis.label}</option>)}</select>
        </label>
        <label className="min-w-0 flex-1 text-xs text-ink-muted">Vertical
          <select value={ySlug} onChange={(event) => setYSlug(event.target.value)} className={selectClass}>{options.map((axis) => <option key={axis.slug} value={axis.slug}>{axis.label}</option>)}</select>
        </label>
        <Button variant="outlined" disabled={busy || xSlug === ySlug || !confirmReset} onClick={() => void run(() => call(BASE, "PUT", { xSlug, ySlug, mapKey: state.mapKey, confirmReset, companyIds: state.companies.map((company) => company.id) }), () => "Axes saved; changed axes cleared placements.")}>Use axes</Button>
      </div>
      <label className="block text-xs"><input type="checkbox" checked={confirmReset} onChange={(event) => setConfirmReset(event.target.checked)} /> I confirm the workspace-wide placement reset when axes change.</label>
      {selected ? <div className="space-y-1 text-xs text-ink-muted">{[state.selection.x!, state.selection.y!].map((axis) => <details key={axis.slug}><summary>{axis.label}: 0 = {axis.lowLabel}; 100 = {axis.highLabel}</summary>{axis.rubric}</details>)}</div> : null}
      {state.candidates.status === "insufficient" ? (
        <p className="text-xs text-ink-muted">Topic axes are suggested once there is enough accepted signal material. {state.candidates.missing.join(" ")}</p>
      ) : state.candidates.candidates.length ? (
        <p className="text-xs text-ink-muted">Suggested topic axes: {state.candidates.candidates.map((candidate) => `${candidate.def.label} (${candidate.companyCount} companies, ${candidate.signalCount} signals, ${candidate.minSignals} to ${candidate.maxSignals} each)`).join("; ")}.</p>
      ) : <p className="text-xs text-ink-muted">No topic stands out yet: no topic has two or more signals at three companies with a clear difference in emphasis.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !selected || !state.companies.length} onClick={() => void run(() => call(`${BASE}/suggest`, "POST", { companyIds: state.companies.map((company) => company.id), mapKey: state.mapKey }), (data) => data?.status === "unresolved" ? `No suggestion: ${String(data.reason)}` : `${Number(data?.proposed ?? 0)} axis score${Number(data?.proposed ?? 0) === 1 ? "" : "s"} proposed for review.`)}>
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
                    <Button disabled={busy || !reason} onClick={() => void run(() => call(`${BASE}/companies/${company.id}/decision`, "POST", { decision: "reject", reasonCode: reason, mapKey: state.mapKey, proposalIds: proposals.map((proposal) => proposal.id) }), () => { setRejecting(null); return "Suggestion rejected."; })}>Reject</Button>
                    <Button variant="text" onClick={() => setRejecting(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button disabled={busy || !complete || proposals.some((proposal) => proposal.stale)} onClick={() => void run(() => call(`${BASE}/companies/${company.id}/decision`, "POST", { decision: "accept", mapKey: state.mapKey, proposalIds: proposals.map((proposal) => proposal.id) }), () => "Placed on the map.")}>Accept</Button>
                    <Button variant="text" onClick={() => { setReason(""); setRejecting(company.id); }}>Reject</Button>
                    <Button variant="text" disabled={busy || proposals.some((proposal) => proposal.stale)} onClick={() => { setAdjusting(company.id); setAdjustX(String(proposals.find((proposal) => proposal.axisSlug === state.selection.x?.slug)?.score ?? 50)); setAdjustY(String(proposals.find((proposal) => proposal.axisSlug === state.selection.y?.slug)?.score ?? 50)); }}>Adjust coordinates</Button>
                    {!complete ? <span className="text-xs text-ink-muted">Only one axis was suggested. You may supply both coordinates as your own adjustment.</span> : <span className="text-xs text-ink-muted">Adjust with coordinate fields or drag the dashed dot.</span>}
                  </div>
                )}
                {adjusting === company.id ? <form className="mt-2 space-y-2" onSubmit={(event) => {
                  event.preventDefault();
                  const x = Number(adjustX); const y = Number(adjustY);
                  if (!adjustX.trim() || !adjustY.trim() || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) { setMessage("Enter both coordinates from 0 to 100."); return; }
                  void run(() => call(`${BASE}/companies/${company.id}/decision`, "POST", { decision: "adjust", x, y, mapKey: state.mapKey, proposalIds: proposals.map((proposal) => proposal.id) }), () => { setAdjusting(null); return "Adjusted position saved."; });
                }}>
                  <label className="block text-xs">Horizontal adjustment: {state.selection.x?.label}<input className={selectClass} type="number" min="0" max="100" step="1" value={adjustX} onChange={(event) => setAdjustX(event.target.value)} /></label>
                  <label className="block text-xs">Vertical adjustment: {state.selection.y?.label}<input className={selectClass} type="number" min="0" max="100" step="1" value={adjustY} onChange={(event) => setAdjustY(event.target.value)} /></label>
                  <Button type="submit" disabled={busy}>Save adjusted coordinates</Button>
                  <Button variant="text" disabled={busy} onClick={() => setAdjusting(null)}>Cancel adjustment</Button>
                </form> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {unscored.length ? (
        <p className="text-xs text-ink-muted">
          Not enough evidence: {unscored.map((company) => `${company.name} (${company.axes.find((axis) => !axis.scorable)?.reason ?? "too few signals"})`).join("; ")}
          {" "}To unlock suggestions, accept more Signals for these companies. <a href="/exploration?tab=signals" className="text-brand-ink underline">Open Signals</a>
        </p>
      ) : null}
      <p className="text-[11px] text-ink-muted">Suggestions use accepted signals only: what a company says about itself and what others report. Nothing is placed until you accept or save an adjustment.</p>
    </div>
  );
}
