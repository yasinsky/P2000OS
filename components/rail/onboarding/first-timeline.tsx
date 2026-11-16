"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { CI_EVENT_TYPE_LABELS, formatEventDate, type CiEvent } from "../../../lib/competitive-intelligence/events";
import { CI_SOURCE_CLASS_LABELS } from "../../../lib/competitive-intelligence/onboarding-vocabulary";
import type { CiSourceClass } from "../../../lib/competitive-intelligence/types";
import { EventModal } from "../timeline/event-modal";
import { Button, CompanyChip, Pill } from "../primitives";

export interface FirstTimelineEvent {
  event: CiEvent;
  /** Class of the page the event was read from ("Release notes", "Newsroom & press"). */
  sourceClass: CiSourceClass | null;
}

const BULK_CONFIDENCE = 90;

function monthLabel(isoDate: string) {
  const [year, month] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, (month || 1) - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Setup's first view of the market: what the timeline will look like, built from the
 * strongest dated candidates the first scans produced. It is an illustration, clearly
 * labelled: a candidate becomes part of the real timeline only when it is accepted in the
 * review queue below. Every entry opens its details, the exact excerpt and the source.
 */
export function FirstTimeline({ shown, strongTotal, queue, hasRegulators }: {
  shown: FirstTimelineEvent[];
  strongTotal: number;
  queue: FirstTimelineEvent[];
  hasRegulators: boolean;
}) {
  const router = useRouter();
  const queueRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string[] | null>(null);
  const [withRegulators, setWithRegulators] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const events = useMemo(() => new Map([...shown, ...queue].map((item) => [item.event.id, item.event])), [shown, queue]);
  const visible = shown.filter((item) => withRegulators || item.event.companyCategory !== "industry_governance");
  const months = [...new Set(visible.map((item) => item.event.eventDate.slice(0, 7)))];
  const confident = queue.filter((item) => (item.event.confidence ?? 0) >= BULK_CONFIDENCE);

  async function review(key: string, items: CiEvent[], decision: "accept" | "reject") {
    setPending(key);
    setError(null);
    setNotice(null);
    try {
      // One request per candidate set: a set is one extraction run for one company.
      const sets = new Map<string, CiEvent[]>();
      for (const event of items) {
        if (!event.operationId) continue;
        const setKey = `${event.companyId}|${event.operationId}`;
        sets.set(setKey, [...(sets.get(setKey) ?? []), event]);
      }
      let done = 0;
      for (const [setKey, members] of sets) {
        const [companyId, setId] = setKey.split("|");
        const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/event-candidates/${encodeURIComponent(setId)}/review`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            itemIds: members.map((event) => event.id),
            decisions: members.map((event) => ({ itemId: event.id, decision, ...(decision === "reject" ? { reasonCode: "irrelevant" } : {}) })),
          }),
        });
        if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The review could not be saved.");
        done += members.length;
      }
      setNotice(decision === "accept" ? `${done} event${done === 1 ? "" : "s"} accepted and placed on the timeline.` : `${done} candidate${done === 1 ? "" : "s"} rejected.`);
      router.refresh();
      // Stay with the queue: the next batch is right here, not somewhere else in the app.
      window.setTimeout(() => queueRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The review could not be saved.");
    } finally {
      setPending(null);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="first-timeline-title" className="rounded-xl border border-line p-3 md:p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="first-timeline-title" className="text-sm font-medium text-ink">Your market timeline, first look</h3>
            <p className="mt-1 max-w-2xl text-xs text-ink-muted">
              Illustration only. These are the strongest dated events found in the first scans (80% confidence or higher), read mainly from release notes, announcements, blogs and roadmaps. Candidates are not part of your timeline until you accept them below.
              {strongTotal > shown.length ? ` Showing ${shown.length} of ${strongTotal}.` : ""}
            </p>
          </div>
          {hasRegulators ? (
            <label className="flex items-center gap-2 text-xs text-ink">
              <input type="checkbox" className="size-4 accent-brand" checked={withRegulators} onChange={(change) => setWithRegulators(change.target.checked)} />
              Show regulator events
            </label>
          ) : null}
        </div>
        {visible.length ? (
          <ol className="relative ml-2 space-y-4 border-l border-line pl-4">
            {months.map((month) => (
              <li key={month}>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">{monthLabel(month)}</p>
                <ul className="space-y-2">
                  {visible.filter((item) => item.event.eventDate.slice(0, 7) === month).map(({ event, sourceClass }) => (
                    <li key={event.id} className="relative">
                      <span aria-hidden="true" className={`absolute -left-[1.3rem] top-3 size-2 rounded-full ${event.state === "accepted" ? "bg-success" : "bg-brand"}`} />
                      <button type="button" onClick={() => setOpen([event.id])} className="w-full rounded-lg border border-line px-3 py-2 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-brand">
                        <span className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <span className="font-medium text-ink">{formatEventDate(event)}</span>
                          <CompanyChip id={event.companyId} name={event.companyName} self={event.companyIsSelf} />
                          <Pill tone="info">{CI_EVENT_TYPE_LABELS[event.eventType]}</Pill>
                          {event.state === "accepted" ? <Pill tone="success">Accepted</Pill> : <Pill tone="warning">Candidate{event.confidence != null ? ` · ${event.confidence}%` : ""}</Pill>}
                          {sourceClass ? <span>from {CI_SOURCE_CLASS_LABELS[sourceClass].toLowerCase()}</span> : null}
                        </span>
                        <span className="mt-1 block text-sm text-ink">{event.description}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
            No dated event reached 80% confidence yet. Scans of newly added competitors may still be running; this fills in as they finish. An empty first timeline is also a valid result for companies that publish few dated announcements.
          </p>
        )}
      </section>

      <section ref={queueRef} id="event-review-queue" aria-labelledby="event-review-title" className="scroll-mt-24 rounded-xl border border-line p-3 md:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="event-review-title" className="text-sm font-medium text-ink">Review queue · {queue.length} event candidate{queue.length === 1 ? "" : "s"}</h3>
            <p className="mt-1 text-xs text-ink-muted">Accepting puts an event on the timeline. Open a candidate to read the exact excerpt and its source before deciding.</p>
          </div>
          {confident.length ? (
            <Button disabled={Boolean(pending)} onClick={() => void review("bulk", confident.map((item) => item.event), "accept")}>
              {pending === "bulk" ? "Accepting…" : `Accept all ${BULK_CONFIDENCE}%+ (${confident.length})`}
            </Button>
          ) : null}
        </div>
        {queue.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {queue.map(({ event, sourceClass }) => (
              <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen([event.id])}>
                  <span className="block text-sm text-ink hover:underline">{event.description}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    <span>{formatEventDate(event)}</span>
                    <span>{event.companyName}</span>
                    <span>{CI_EVENT_TYPE_LABELS[event.eventType]}</span>
                    {event.confidence != null ? <Pill tone={event.confidence >= 80 ? "success" : event.confidence >= 60 ? "info" : "warning"}>{event.confidence}%</Pill> : null}
                    {sourceClass ? <span>{CI_SOURCE_CLASS_LABELS[sourceClass]}</span> : null}
                  </span>
                </button>
                <span className="flex gap-1">
                  <Button variant="outlined" disabled={Boolean(pending)} onClick={() => void review(`${event.id}:accept`, [event], "accept")}>{pending === `${event.id}:accept` ? "Saving…" : "Accept"}</Button>
                  <Button variant="text" disabled={Boolean(pending)} onClick={() => void review(`${event.id}:reject`, [event], "reject")}>{pending === `${event.id}:reject` ? "Saving…" : "Reject"}</Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-subtle px-3 py-3 text-sm text-ink-muted">Nothing is waiting for review. New candidates appear here after each scan.</p>
        )}
        {notice ? <p role="status" className="mt-2 text-sm text-success">{notice}</p> : null}
        {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      </section>

      <EventModal ids={open} events={events} readOnlyCompanyIds={[]} onClose={() => setOpen(null)} onPick={(id) => setOpen([id])} />
    </div>
  );
}
