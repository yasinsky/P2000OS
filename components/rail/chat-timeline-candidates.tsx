"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Statement } from "../../lib/statements";
import { CI_EVENT_TYPES, CI_EVENT_TYPE_LABELS, formatEventDate, normalizeEventDate, type CiEvent } from "../../lib/competitive-intelligence/events";
import { CI_REJECTION_REASONS, type CiRejectionReason } from "../../lib/competitive-intelligence/types";
import { Button } from "./primitives";

type CandidateSet = {
  companyId: string; operationId: string; status: "proposed" | "none" | "unresolved";
  candidates: CiEvent[]; reason?: string; rejections: { code: string; message: string; index: number; existingEventId?: string }[];
};

export function ChatTimelineCandidates({ statements, question, scope, marketContext = true, autoStart = false }: {
  statements: Statement[]; question: string; scope?: string; marketContext?: boolean; autoStart?: boolean;
}) {
  const [approved, setApproved] = useState(autoStart);
  const [busy, setBusy] = useState(false);
  const [sets, setSets] = useState<CandidateSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const count = new Set(statements.map((statement) => statement.companyId)).size;
  const needsDate = statements.filter((statement) => /\b(deadline|consultation|effective|release|launch|published|publication|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(statement.text) && !/\b(?:19|20)\d{2}\b/.test(statement.text));

  async function find() {
    if (busy || !approved || !statements.length) return;
    setBusy(true);
    setError(null);
    try {
      const retryIds = sets ? new Set(sets.filter((set) => set.status === "unresolved").map((set) => set.companyId)) : null;
      const selected = retryIds ? statements.filter((statement) => retryIds.has(statement.companyId)) : statements;
      const response = await fetch("/api/v1/competitive-intelligence/chat/events", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, scope, marketContext, statementIds: selected.map((statement) => statement.id), approved: true }),
      });
      const body = await response.json() as { sets?: CandidateSet[]; error?: string };
      if (!response.ok || !body.sets) throw new Error(body.error ?? "Candidate extraction failed. Check the company review queue before retrying; earlier proposals may already be saved.");
      const received = body.sets;
      setSets((current) => current ? [...current.filter((set) => !received.some((next) => next.companyId === set.companyId)), ...received] : received);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Candidate extraction failed. Check the review queue before retrying.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (autoStart && !started.current) { started.current = true; void find(); }
    // Input is a fixed snapshot of one reading request, not changing page filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <section aria-label="Timeline candidates" className="mt-3 space-y-3 border-t border-line pt-3">
    <h3 className="font-medium">Timeline candidates</h3>
    {!sets ? <>
      <p className="text-xs text-ink-muted">Reads these {statements.length} stored excerpts, not whole sources or current filters. Confidential AI extraction: up to $0.08 per organisation ({count} total; up to ${(count * 0.08).toFixed(2)}). No web search. Proposals are saved for review, never automatically accepted.</p>
      <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />Approve candidate extraction for this selection</label>
      <Button variant="outlined" disabled={!approved || busy || !statements.length} onClick={() => void find()}>{busy ? "Finding Timeline candidates…" : error ? "Retry finding candidates" : "Find timeline candidates"}</Button>
    </> : <p className="text-xs text-ink-muted">Proposals are saved in the company review queue. Only accepted events appear on Timeline by default. Leaving this panel does not accept anything.</p>}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    {sets?.some((set) => set.status === "unresolved") ? <Button variant="outlined" disabled={busy} onClick={() => void find()}>{busy ? "Retrying…" : `Retry unresolved organisations · up to $${(sets.filter((set) => set.status === "unresolved").length * 0.08).toFixed(2)}`}</Button> : null}
    {sets?.map((set) => <div key={set.operationId} className="space-y-2">
      <p className="text-xs font-medium">{statements.find((statement) => statement.companyId === set.companyId)?.companyName}: {set.candidates.length} extracted proposals · review status below</p>
      <Link prefetch={false} className="text-xs text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(set.companyId)}?event=${encodeURIComponent(set.operationId)}#profile-review`}>Save for review · open queue</Link>
      {set.status === "unresolved" ? <p role="alert" className="text-xs text-danger">{set.reason} No event was accepted. Retry this selection above.</p> : null}
      {set.status === "none" ? <p className="text-xs">No new supported dated events. Existing proposals/accepted events are not duplicated.</p> : null}
      {set.rejections.map((rejection, index) => <p className="text-xs text-warning" key={index}>{rejection.code === "INVALID_DATE" || rejection.code === "DATE_NOT_IN_EVIDENCE" ? "Needs date — " : "Not proposed — "}{rejection.message} Not eligible for acceptance.{rejection.existingEventId ? <> <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline&scope=${encodeURIComponent(set.companyId)}&state=all&event=${encodeURIComponent(rejection.existingEventId)}`}>Inspect existing event</Link></> : null}</p>)}
      {set.candidates.map((candidate) => <CandidateReview key={candidate.id} candidate={candidate} scope={scope} />)}
    </div>)}
    {needsDate.length ? <details className="text-xs"><summary>Needs date · {needsDate.length} excerpt(s) without a stated year</summary><p>These are source excerpts, not accepted events. Find a source that resolves the occurrence date/year and select it for reading before proposing again. Never substitute the retrieval date.</p>{needsDate.map((statement) => <blockquote key={statement.id} className="my-2 border-l-2 border-line pl-2">{statement.text} <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${statement.evidenceId}`}>Source</Link></blockquote>)}</details> : null}
  </section>;
}

function CandidateReview({ candidate, scope }: { candidate: CiEvent; scope?: string }) {
  const [reviewing, setReviewing] = useState(false);
  const [description, setDescription] = useState(candidate.description);
  const [date, setDate] = useState(candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate);
  const [precision, setPrecision] = useState(candidate.datePrecision);
  const [type, setType] = useState(candidate.eventType);
  const [reason, setReason] = useState<CiRejectionReason>("irrelevant");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ state: "accepted" | "rejected"; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changed = description.trim() !== candidate.description || date !== (candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate) || precision !== candidate.datePrecision || type !== candidate.eventType;
  const displayed = result?.state === "accepted" ? { ...candidate, description, eventDate: normalizeEventDate(date, precision) ?? candidate.eventDate, datePrecision: precision, eventType: type } : candidate;
  const timelineScope = candidate.companyCategory === "industry_governance" ? scope : candidate.companyId;

  async function decide(reject = false) {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(candidate.companyId)}/event-candidates/${encodeURIComponent(candidate.operationId!)}/review`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemIds: [candidate.id], decisions: [{
          itemId: candidate.id, decision: reject ? "reject" : changed ? "edit" : "accept",
          ...(reject ? { reasonCode: reason } : changed ? { editedValue: description, editedEvent: { eventDate: date, datePrecision: precision, eventType: type } } : {}),
        }] }),
      });
      const body = await response.json() as { accepted?: string[]; edited?: string[]; rejected?: string[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Review could not be saved.");
      const id = reject ? body.rejected?.[0] : body.edited?.[0] ?? body.accepted?.[0];
      if (!id) throw new Error("No saved review was returned. Open the queue to verify its current state.");
      setResult({ state: reject ? "rejected" : "accepted", id });
      setReviewing(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Review failed; open the queue to check its state."); }
    finally { setBusy(false); }
  }
  return <article className="space-y-2 rounded border border-line bg-surface p-3">
    <p className="font-medium">{displayed.description}</p>
    <p className="text-xs">{displayed.companyName} · {CI_EVENT_TYPE_LABELS[displayed.eventType]} · {formatEventDate(displayed)} ({displayed.datePrecision} precision){displayed.eventDate > new Date().toISOString().slice(0, 10) ? " · Future / scheduled, not yet occurred" : ""}</p>
    {candidate.companyCategory === "industry_governance" ? <p className="text-xs text-ink-muted">Regulatory market context · no applicability to selected companies inferred.</p> : null}
    {candidate.context ? <p className="text-xs">{candidate.context}</p> : null}
    <p className="text-xs text-ink-muted">Rationale: {candidate.rationale || "No rationale supplied."} Verify occurrence vs publication/effective date and any ambiguity before acceptance.</p>
    {candidate.citations.map((citation, index) => <blockquote key={index} className="border-l-2 border-line pl-2 text-xs">{citation.excerpt} <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${citation.evidenceId}`}>Source · {citation.evidenceTitle ?? "captured evidence"}</Link></blockquote>)}
    {result ? <p role="status" className="text-xs">{result.state === "accepted" ? <>Accepted · <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline${timelineScope ? `&scope=${encodeURIComponent(timelineScope)}` : ""}&event=${encodeURIComponent(result.id)}${candidate.companyCategory === "industry_governance" ? "&market=1" : ""}`}>View accepted event on Timeline</Link></> : "Rejected · not added to Timeline"}</p> : reviewing ? <div className="space-y-2">
      <label className="block text-xs">Description<input className="mt-1 w-full rounded border border-line bg-surface p-1" value={description} maxLength={140} disabled={busy} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="block text-xs">Event type<select className="mt-1 w-full rounded border border-line bg-surface p-1" value={type} disabled={busy} onChange={(event) => { const found = CI_EVENT_TYPES.find((item) => item === event.target.value); if (found) setType(found); }}>{CI_EVENT_TYPES.map((item) => <option key={item} value={item}>{CI_EVENT_TYPE_LABELS[item]}</option>)}</select></label>
      <label className="block text-xs">Date precision<select className="ml-2 rounded border border-line bg-surface p-1" value={precision} disabled={busy} onChange={(event) => { const next = event.target.value === "month" ? "month" : "day"; setPrecision(next); if (next === "month") setDate((current) => current.slice(0, 7)); }}><option value="day">Day</option><option value="month">Month</option></select></label>
      <label className="block text-xs">Occurrence / effective date (not retrieved date)<input type={precision === "month" ? "month" : "date"} className="mt-1 w-full rounded border border-line bg-surface p-1" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} /></label>
      <p className="text-xs">Date corrections must be supported by a cited excerpt. Month-only evidence cannot be promoted to a specific day.</p>
      <div className="flex flex-wrap gap-1"><Button disabled={busy || !description.trim() || !date} onClick={() => void decide()}>{busy ? "Saving…" : "Confirm add to Timeline"}</Button><Button variant="text" disabled={busy} onClick={() => setReviewing(false)}>Cancel · keep for review</Button></div>
    </div> : <Button variant="outlined" onClick={() => setReviewing(true)}>Add to Timeline · review</Button>}
    {!result ? <div className="flex flex-wrap items-center gap-2"><select aria-label="Rejection reason" className="min-w-0 max-w-full rounded border border-line bg-surface p-1 text-xs" disabled={busy} value={reason} onChange={(event) => { const found = CI_REJECTION_REASONS.find(([code]) => code === event.target.value); if (found) setReason(found[0]); }}>{CI_REJECTION_REASONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select><Button variant="text" disabled={busy} onClick={() => void decide(true)}>Reject candidate</Button></div> : null}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
  </article>;
}
