"use client";

import { isAutoFiled, reviewStatus } from "../../../lib/competitive-intelligence/auto-filing";
import { AutoFiledControls } from "../auto-filed-controls";
import { useEffect, useState } from "react";
import { CI_EVENT_TYPE_LABELS, formatEventDate, type CiEvent } from "../../../lib/competitive-intelligence/events";
import { CI_EVENT_LINK_RELATION_LABELS, linkedKindLabel, type CiEventLink, type CiEventLinkSuggestion } from "../../../lib/competitive-intelligence/event-links";
import { StatusMessage, useApiAction } from "../../competitive-intelligence-actions";
import { Modal } from "../interactive";
import { EventThread } from "./event-thread";
import { Pill } from "../primitives";
import { WorkingContextLink } from "../working-context-link";


/**
 * Event detail, following the evidence-detail pattern: attributes first, then the
 * evidence it rests on (exact excerpts), its provenance, and the supersession chain.
 * A cluster opens as a short list to pick from.
 */
export function EventModal({ ids, events, readOnlyCompanyIds, onClose, onPick, onBack, unavailable, returnTo }: {
  ids: string[] | null;
  events: Map<string, CiEvent>;
  readOnlyCompanyIds: string[];
  onClose: () => void;
  onPick: (id: string) => void;
  /** Present after following a link from another event or a cluster list. */
  onBack?: () => void;
  /** Linked events that could not be opened (missing or not accessible). */
  unavailable?: Set<string>;
  /** Where the user came from (e.g. the Ask candidate panel); shown only when no event trail is active. */
  returnTo?: { href: string; label: string };
}) {
  const single = ids?.length === 1 ? events.get(ids[0]) ?? null : null;
  const title = !ids ? "Event" : single ? single.description : `${ids.length} events`;
  return (
    <Modal open={Boolean(ids)} onClose={onClose} title={title} wide>
      {!onBack && returnTo ? <a className="mb-3 inline-block text-sm text-brand-ink hover:underline" href={returnTo.href}>← Back to {returnTo.label}</a> : null}
      {onBack ? <button type="button" className="mb-3 text-sm text-brand-ink hover:underline" onClick={onBack}>← Back to the previous event</button> : null}
      {ids && !single ? (
        <ul className="divide-y divide-line">
          {ids.map((id) => events.get(id)).filter((event): event is CiEvent => Boolean(event)).map((event) => (
            <li key={event.id}>
              <button type="button" onClick={() => onPick(event.id)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-subtle">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{event.description}</span>
                  <span className="block text-xs text-ink-muted">{event.companyName} · {CI_EVENT_TYPE_LABELS[event.eventType]} · {formatEventDate(event)}</span>
                </span>
                <Pill tone={reviewStatus(event).tone}>{reviewStatus(event).label}</Pill>
              </button>
            </li>
          ))}
        </ul>
      ) : single ? <EventDetail key={single.id} event={single} events={events} onPick={onPick} unavailable={unavailable} readOnly={readOnlyCompanyIds.includes(single.companyId)} /> : null}
    </Modal>
  );
}

function EventDetail({ event, events, onPick, readOnly, unavailable }: { event: CiEvent; events: Map<string, CiEvent>; onPick: (id: string) => void; readOnly: boolean; unavailable?: Set<string> }) {
  const [chain, setChain] = useState<CiEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/competitive-intelligence/events/${event.id}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("load"))))
      .then((body: { chain: CiEvent[] }) => { if (!cancelled) setChain(body.chain); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [event.id]);
  return (
    <div className="space-y-5 text-sm">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
        <Attribute label="Organisation">{event.companyName}{event.companyIsSelf ? " (you)" : ""}{event.companyArchived ? " · archived" : ""}</Attribute>
        <Attribute label="Type">{CI_EVENT_TYPE_LABELS[event.eventType]}{event.appearanceRole ? ` · ${event.appearanceRole}` : ""}</Attribute>
        <Attribute label="Date">{formatEventDate(event)} <span className="text-ink-muted">({event.datePrecision === "month" ? "month precision" : "exact day"})</span></Attribute>
        <Attribute label="Review state"><Pill tone={reviewStatus(event).tone}>{reviewStatus(event).label}</Pill>{!isAutoFiled(event) && reviewStatus(event).hint ? <span className="ml-2 text-xs text-ink-muted">{reviewStatus(event).hint}</span> : null}{event.rejectionReason ? <span className="ml-2 text-ink-muted">{event.rejectionReason}</span> : null}</Attribute>
        <Attribute label="Origin">{event.origin === "manual" ? "Entered by hand" : "Extracted from evidence"}</Attribute>
        {event.confidence != null ? <Attribute label="Confidence">{event.confidence}/100</Attribute> : null}
      </dl>
      {event.context ? <p className="text-ink">{event.context}</p> : null}

      <EventDates event={event} />

      {isAutoFiled(event) ? <div className="space-y-1"><AutoFiledControls entity="event" id={event.id} showPill={false} />{reviewStatus(event).hint ? <p className="text-xs text-ink-muted">{reviewStatus(event).hint}</p> : null}</div> : null}
      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Evidence</h3>
        {event.citations.length ? (
          <ul className="space-y-3">
            {event.citations.map((citation) => (
              <li key={citation.evidenceId} className="rounded-lg border border-line p-3">
                <blockquote className="border-l-2 border-line-strong pl-3 text-ink">&ldquo;{citation.excerpt}&rdquo;</blockquote>
                <p className="mt-2 text-xs text-ink-muted">
                  <WorkingContextLink className="text-brand-ink hover:underline" href={`/competitive-intelligence/evidence/${citation.evidenceId}`}>{citation.evidenceTitle ?? "Stored evidence"}</WorkingContextLink>
                  {event.companyCategory === "industry_governance" ? <> · <WorkingContextLink className="text-brand-ink hover:underline" href={`/dataset?tab=regulators&update=${encodeURIComponent(citation.evidenceId)}&showArchived=1`}>Regulatory update / triage</WorkingContextLink></> : null}
                  {citation.sourceUrl ? <> · <a className="text-brand-ink hover:underline" href={citation.sourceUrl} target="_blank" rel="noreferrer">Original source ↗</a></> : null}
                  {citation.publishedAt ? ` · published ${citation.publishedAt.slice(0, 10)}` : citation.retrievedAt ? ` · retrieved ${citation.retrievedAt.slice(0, 10)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-subtle px-3 py-2 text-ink-muted">
            No stored evidence. This event rests on the note below{event.sourceUrl ? <> and a source that could not be collected: <a className="text-brand-ink hover:underline" href={event.sourceUrl} target="_blank" rel="noreferrer">{event.sourceUrl}</a></> : null}.
          </p>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Provenance</h3>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {event.manualNote ? <Attribute label={event.origin === "manual" ? "Note" : "Correction note"}>{event.manualNote}</Attribute> : null}
          {event.rationale ? <Attribute label="Why it was proposed">{event.rationale}</Attribute> : null}
          {event.operationId ? <Attribute label="Extraction run"><code className="text-xs">{event.operationId}</code></Attribute> : null}
          {event.schemaVersion ? <Attribute label="Extraction schema">{event.schemaVersion}{event.taskId ? <> · task <code className="text-xs">{event.taskId}</code></> : null}</Attribute> : null}
          <Attribute label="Recorded">{event.createdAt.slice(0, 16).replace("T", " ")}{event.reviewedAt ? ` · reviewed ${event.reviewedAt.slice(0, 10)}` : ""}</Attribute>
        </dl>
      </section>

      <EventLinks event={event} events={events} onPick={onPick} readOnly={readOnly} />

      <EventThread event={event} events={events} onPick={onPick} unavailable={unavailable} />

      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Versions</h3>
        {failed ? <p className="text-ink-muted">The version history could not be loaded.</p> : !chain ? <p className="text-ink-muted">Loading…</p> : chain.length > 1 ? (
          <ol className="space-y-1">
            {chain.map((version, index) => (
              <li key={version.id} className="flex flex-wrap gap-x-2 text-sm">
                <span className="font-medium text-ink">{index === 0 ? "Current" : `Replaced ${chain[index - 1].createdAt.slice(0, 10)}`}</span>
                <span className="text-ink-muted">{formatEventDate(version)} · {version.description}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-ink-muted">Original version; never corrected.</p>}
      </section>

      {event.state === "accepted" && !readOnly ? <CorrectionForm event={event} /> : null}
    </div>
  );
}

/** Every date the event states, each with its label. Older events carry one date and show just that. */
function EventDates({ event }: { event: CiEvent }) {
  const dates = event.dates.length ? event.dates : [{ label: "Date", date: event.eventDate, datePrecision: event.datePrecision }];
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Dates</h3>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {dates.map((entry) => {
          const headline = entry.date === event.eventDate && entry.datePrecision === event.datePrecision;
          return (
            <li key={`${entry.label}-${entry.date}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2">
              <span className="text-ink">{entry.label}{headline && dates.length > 1 ? <span className="ml-2 text-xs text-ink-muted">shown on the timeline</span> : null}</span>
              <span className="font-medium text-ink">{formatEventDate({ eventDate: entry.date, datePrecision: entry.datePrecision })}{entry.datePrecision === "month" ? <span className="ml-1 text-xs font-normal text-ink-muted">(month)</span> : null}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EventHref({ event, children }: { event: CiEvent; children: React.ReactNode }) {
  return <WorkingContextLink className="text-brand-ink hover:underline" href={`/context?tab=timeline&market=1&event=${encodeURIComponent(event.id)}`}>{children}</WorkingContextLink>;
}

/**
 * Events connected to this one, such as a regulatory update and the vendor webinar, whitepaper, blog post
 * or LinkedIn post that answers it. A link exists only after a reviewer verifies it here; suggestions are
 * computed from wording and timing and are never saved until verified.
 */
function EventLinks({ event, events, onPick, readOnly }: { event: CiEvent; events: Map<string, CiEvent>; onPick: (id: string) => void; readOnly: boolean }) {
  const [state, setState] = useState<{ links: CiEventLink[]; suggestions: CiEventLinkSuggestion[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const { act, pending, message, tone } = useApiAction();
  const base = `/api/v1/competitive-intelligence/events/${event.id}/links`;
  useEffect(() => {
    let cancelled = false;
    fetch(base)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("load"))))
      .then((body: { links: CiEventLink[]; suggestions: CiEventLinkSuggestion[] }) => { if (!cancelled) setState(body); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [base]);
  async function refresh() {
    const response = await fetch(base);
    if (response.ok) setState(await response.json());
  }
  const open = (other: CiEvent, label: React.ReactNode) => events.has(other.id)
    ? <button type="button" className="text-left text-brand-ink hover:underline" onClick={() => onPick(other.id)}>{label}</button>
    : <EventHref event={other}>{label}</EventHref>;
  const suggestions = (state?.suggestions ?? []).filter((item) => !dismissed.has(item.event.id));
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Linked events</h3>
      {failed ? <p className="text-ink-muted">Linked events could not be loaded.</p> : !state ? <p className="text-ink-muted">Loading…</p> : (
        <div className="space-y-3">
          {state.links.length ? (
            <ul className="space-y-2">
              {state.links.map((link) => (
                <li key={link.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-line p-3">
                  <div className="min-w-0">
                    <p className="text-xs text-ink-muted">{linkedKindLabel(link.event)} · {CI_EVENT_LINK_RELATION_LABELS[link.relation]} · verified {link.verifiedAt.slice(0, 10)}</p>
                    <p>{open(link.event, link.event.description)}</p>
                    <p className="text-xs text-ink-muted">{link.event.companyName} · {formatEventDate(link.event)}</p>
                  </div>
                  {!readOnly ? <button type="button" className="text-sm text-ink-muted hover:underline" disabled={pending} onClick={() => void act(base, { linkId: link.id }, { method: "DELETE", success: "Link removed.", onSuccess: () => void refresh() })}>Remove link</button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-muted">No verified links yet.</p>}
          {event.state !== "accepted" ? (
            <p className="text-xs text-ink-muted">Review this event first. Links can be verified once it is accepted.</p>
          ) : !readOnly && suggestions.length ? (
            <div>
              <p className="mb-1 text-xs font-medium text-ink">Possibly connected. Verify to link.</p>
              <ul className="space-y-2">
                {suggestions.map((item) => (
                  <li key={item.event.id} className="rounded-lg bg-subtle p-3">
                    <p className="text-xs text-ink-muted">{linkedKindLabel(item.event)} · would be linked as {CI_EVENT_LINK_RELATION_LABELS[item.relation].toLowerCase()}</p>
                    <p>{open(item.event, item.event.description)}</p>
                    <p className="text-xs text-ink-muted">{item.event.companyName} · {formatEventDate(item.event)} · {item.reason}</p>
                    <div className="mt-2 flex gap-3">
                      <button type="button" className="button secondary" disabled={pending} onClick={() => void act(base, { linkedEventId: item.event.id }, { success: "Link verified.", onSuccess: () => void refresh() })}>Verify link</button>
                      <button type="button" className="text-sm text-ink-muted hover:underline" onClick={() => setDismissed((current) => new Set(current).add(item.event.id))}>Not connected</button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <StatusMessage message={message} tone={tone} />
        </div>
      )}
    </section>
  );
}

function Attribute({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="break-words text-ink">{children}</dd>
    </div>
  );
}

function CorrectionForm({ event }: { event: CiEvent }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(event.datePrecision === "month" ? event.eventDate.slice(0, 7) : event.eventDate);
  const [description, setDescription] = useState(event.description);
  const [note, setNote] = useState("");
  const { act, pending, message, tone } = useApiAction();
  if (!open) {
    return <button type="button" className="text-sm font-medium text-brand-ink hover:underline" onClick={() => setOpen(true)}>Correct this event</button>;
  }
  return (
    <form
      className="space-y-3 rounded-lg border border-line p-3"
      onSubmit={(submit) => {
        submit.preventDefault();
        void act(`/api/v1/competitive-intelligence/events/${event.id}/corrections`, { eventDate: date, datePrecision: event.datePrecision, description, manualNote: note }, { success: "Correction saved. The earlier version stays in the history." });
      }}
    >
      <p className="text-xs text-ink-muted">A correction is saved as a new version; this one stays in the history.</p>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label className="text-xs text-ink-muted">Date<input className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink" value={date} onChange={(change) => setDate(change.target.value)} placeholder={event.datePrecision === "month" ? "YYYY-MM" : "YYYY-MM-DD"} /></label>
        <label className="text-xs text-ink-muted">Description<input className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink" maxLength={140} value={description} onChange={(change) => setDescription(change.target.value)} /></label>
      </div>
      <label className="block text-xs text-ink-muted">Why the correction (required)<input required className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink" value={note} onChange={(change) => setNote(change.target.value)} /></label>
      <div className="flex items-center gap-3">
        <button type="submit" className="button primary" disabled={pending || !note.trim()}>{pending ? "Saving…" : "Save correction"}</button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}
