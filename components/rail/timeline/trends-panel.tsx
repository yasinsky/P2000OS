"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { formatEventDate, type CiEvent } from "../../../lib/competitive-intelligence/events";
import type { CiTrend } from "../../../lib/competitive-intelligence/events-repository";
import { CI_REJECTION_REASONS } from "../../../lib/competitive-intelligence/types";
import { Pill } from "../primitives";

export interface TrendCompany {
  id: string;
  name: string;
  acceptedEvents: number;
  readOnly: boolean;
}

const MIN_EVENTS = 3;

/**
 * Trends side panel: generated, cited statements about each entity's trajectory.
 * Proposed trends are reviewed here; selecting a trend highlights the events it cites.
 * They are not Thinking points, which stay the person's own notes on the overview.
 */
export function TrendsPanel({ trends, companies, selected, onSelect, events }: {
  trends: CiTrend[];
  companies: TrendCompany[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  events: Map<string, CiEvent>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [company, setCompany] = useState(companies.find((item) => item.acceptedEvents >= MIN_EVENTS && !item.readOnly)?.id ?? companies[0]?.id ?? "");
  const visible = trends.filter((trend) => trend.state !== "rejected");
  const chosen = companies.find((item) => item.id === company);

  function post(endpoint: string, body: Record<string, unknown>, done: (result: Record<string, unknown>) => string) {
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const result = await response.json() as Record<string, unknown>;
        if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "The request could not be completed.");
        setMessage(done(result));
        router.refresh();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "The request could not be completed.");
      } finally {
        window.dispatchEvent(new Event("ci-operations-refresh"));
      }
    });
  }

  function summarise() {
    post(`/api/v1/competitive-intelligence/companies/${company}/trends`, {}, (result) => {
      if (result.status === "insufficient") return (result.missing as string[]).join(" ");
      if (result.status === "unresolved") return `${String(result.reason)} Accepted events still show on the timeline.`;
      return Number(result.proposed) ? `${result.proposed} trend${Number(result.proposed) === 1 ? "" : "s"} proposed. Review them below.` : "No clear trajectory in the accepted events yet.";
    });
  }

  return (
    <aside className="rounded-xl bg-surface shadow-sm ring-1 ring-line" aria-label="Trends">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-sm font-medium text-ink">Trends</h2>
        <p className="mt-0.5 text-xs text-ink-muted">How each organisation evolved, summarised from accepted events. Every trend cites at least two of them.</p>
      </header>
      <div className="space-y-3 p-4">
        {companies.length ? (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-ink-muted">
              Summarise for
              <select value={company} onChange={(change) => setCompany(change.target.value)} className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink">
                {companies.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.acceptedEvents} accepted</option>)}
              </select>
            </label>
            {chosen && chosen.acceptedEvents < MIN_EVENTS ? (
              <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-ink-muted">
                {chosen.name} has {chosen.acceptedEvents} accepted event{chosen.acceptedEvents === 1 ? "" : "s"}; trends need at least {MIN_EVENTS}. Add events on the company page or accept extracted ones in its review queue.
              </p>
            ) : null}
            <button type="button" className="button secondary w-full" disabled={pending || !chosen || chosen.readOnly || chosen.acceptedEvents < MIN_EVENTS} onClick={summarise}>
              {pending ? "Working…" : "Summarise trends"}
            </button>
          </div>
        ) : null}
        {message ? <p role="status" className="text-xs text-ink">{message}</p> : null}
        {selected ? <button type="button" className="text-xs font-medium text-brand-ink hover:underline" onClick={() => onSelect(null)}>Clear highlight</button> : null}
        {visible.length ? (
          <ul className="space-y-2">
            {visible.map((trend) => {
              const cited = trend.citations.map((citation) => citation.eventId && events.get(citation.eventId)).filter((event): event is CiEvent => Boolean(event));
              const active = selected === trend.id;
              return (
                <li key={trend.id} className={`rounded-lg border p-3 ${active ? "border-brand bg-brand-tint/40" : "border-line"} ${trend.state === "proposed" ? "border-dashed" : ""}`}>
                  <button type="button" className="w-full text-left" onClick={() => onSelect(active ? null : trend.id)} aria-pressed={active}>
                    <span className="mb-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span>{trend.companyName ?? "Market"}</span>
                      <Pill tone={trend.state === "accepted" ? "success" : "warning"}>{trend.state}</Pill>
                      <span>{trend.confidence}/100</span>
                    </span>
                    <span className="block text-sm text-ink">{trend.statement}</span>
                    <span className="mt-1 block text-xs text-ink-muted">
                      Cites {trend.citations.length} event{trend.citations.length === 1 ? "" : "s"}
                      {cited.length ? `: ${cited.map((event) => `${formatEventDate(event)} ${event.description}`).join("; ")}` : ""}
                      {cited.length < trend.citations.length ? ` (${trend.citations.length - cited.length} not shown with the current filters)` : ""}
                    </span>
                  </button>
                  {trend.state === "proposed" ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button type="button" className="button primary" disabled={pending} onClick={() => post(`/api/v1/competitive-intelligence/trends/${trend.id}/review`, { decision: "accept" }, () => "Trend accepted.")}>Accept</button>
                      {rejecting === trend.id ? (
                        <>
                          <select aria-label="Why reject?" value={reasons[trend.id] ?? ""} onChange={(change) => setReasons((state) => ({ ...state, [trend.id]: change.target.value }))} className="h-8 rounded-md border border-line-strong bg-surface px-2 text-xs text-ink">
                            <option value="" disabled>Why reject?</option>
                            {CI_REJECTION_REASONS.map(([slug, label]) => <option key={slug} value={slug}>{label}</option>)}
                          </select>
                          <button type="button" className="button secondary" disabled={pending || !reasons[trend.id]} onClick={() => post(`/api/v1/competitive-intelligence/trends/${trend.id}/review`, { decision: "reject", reasonCode: reasons[trend.id] }, () => "Trend rejected; it is kept in history.")}>Reject</button>
                        </>
                      ) : <button type="button" className="button secondary" disabled={pending} onClick={() => setRejecting(trend.id)}>Reject…</button>}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : <p className="py-4 text-center text-sm text-ink-muted">No trends yet. They appear once an organisation has at least {MIN_EVENTS} accepted events and you summarise them.</p>}
      </div>
    </aside>
  );
}
