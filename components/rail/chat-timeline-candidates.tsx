"use client";

import { useEffect, useRef, useState } from "react";
import { WorkingContextLink as Link } from "./working-context-link";
import { mergeCandidateResults, candidateResultSummary, candidateSessionKey, loadCandidateAttempts, saveCandidateAttempts, type CandidateAttempts, type ChatEventResult as CandidateSet } from "../../lib/chat-event-session";
import type { Statement } from "../../lib/statements";
import { CI_EVENT_TYPES, CI_EVENT_TYPE_LABELS, formatEventDate, normalizeEventDate, type CiEvent } from "../../lib/competitive-intelligence/events";
import { explainProblem } from "../../lib/problem-hints";
import { CI_REJECTION_REASONS, type CiRejectionReason } from "../../lib/competitive-intelligence/types";
import { Button } from "./primitives";

// The panel re-reads saved state after a decision and the card remounts under a new key, so the
// "focus the outcome" intent has to outlive the component instance that made the decision.
let focusOutcomeFor: { id: string; until: number } | null = null;
const unresolvedHint = (reason: string | undefined) => explainProblem({ message: reason });

export function ChatTimelineCandidates({ statements, question, scope, marketContext = true, autoStart = false, sessionKey }: {
  statements: Statement[]; question: string; scope?: string; marketContext?: boolean; autoStart?: boolean; sessionKey?: string;
}) {
  const [approved, setApproved] = useState(autoStart);
  const [busy, setBusy] = useState(false);
  const [sets, setSets] = useState<CandidateSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const inFlight = useRef(false);
  const attempts = useRef<CandidateAttempts>({});
  const [hasAttempts, setHasAttempts] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [recovering, setRecovering] = useState(true);
  const storageKey = candidateSessionKey(sessionKey, { statements, question, scope, marketContext });
  const count = new Set(statements.map((statement) => statement.companyId)).size;
  const needsDate = statements.filter((statement) => /\b(deadline|consultation|effective|release|launch|published|publication|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(statement.text) && !/\b(?:19|20)\d{2}\b/.test(statement.text));

  function merge(received: CandidateSet[]) {
    setSets((current) => mergeCandidateResults(current, received));
  }
  async function retrieve() {
    const groups = new Map<string, string[]>();
    for (const [companyId, ids] of Object.entries(attempts.current)) {
      for (const id of ids) groups.set(id, [...(groups.get(id) ?? []), companyId]);
    }
    // Check every group even if one read fails, preserving all successfully recovered work.
    let failed = 0;
    const recovered = new Map<string, CandidateSet[]>();
    for (const [id, companyIds] of groups) {
      try {
        const query = new URLSearchParams({ requestId: id });
        companyIds.forEach((companyId) => query.append("companyId", companyId));
        const response = await fetch(`/api/v1/competitive-intelligence/chat/events?${query}`, { cache: "no-store" });
        const body = await response.json() as { sets?: CandidateSet[]; error?: string };
        if (!response.ok || !body.sets) throw new Error(body.error ?? "Saved candidate status could not be retrieved.");
        recovered.set(id, body.sets);
      } catch { failed++; }
    }
    // Shared retries can interleave differently for each organisation. Apply its own attempt order.
    for (const [companyId, ids] of Object.entries(attempts.current)) {
      merge(ids.flatMap((id) => (recovered.get(id) ?? []).filter((set) => set.companyId === companyId)));
    }
    if (failed) throw new Error(`Could not check ${failed} saved request${failed === 1 ? "" : "s"}. Recovered results remain visible. Check saved status again before starting more extraction.`);
  }
  async function check() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await retrieve(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Status could not be checked. Try checking again; no new extraction was started."); }
    finally { inFlight.current = false; setBusy(false); setRecovering(false); }
  }
  async function find() {
    if (inFlight.current || !approved || !statements.length) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const selectedCompanies = sets ? sets.filter((set) => set.status === "unresolved" || set.status === "not_started").map((set) => set.companyId) : [...new Set(statements.map((statement) => statement.companyId))];
      const newId = crypto.randomUUID();
      for (const companyId of selectedCompanies) {
        // Missing operations reuse the original request identity. Explicit retries of failed runs get a new one.
        if (!attempts.current[companyId] || sets?.some((set) => set.companyId === companyId && set.status === "unresolved")) attempts.current[companyId] = [...(attempts.current[companyId] ?? []), newId];
      }
      setHasAttempts(true);
      if (!saveCandidateAttempts(storageKey, attempts.current)) setStorageWarning(true);
      const groups = new Map<string, string[]>();
      for (const companyId of selectedCompanies) {
        const id = attempts.current[companyId].at(-1)!;
        groups.set(id, [...(groups.get(id) ?? []), companyId]);
      }
      for (const [requestId, companyIds] of groups) {
        const selected = statements.filter((statement) => companyIds.includes(statement.companyId));
        const response = await fetch("/api/v1/competitive-intelligence/chat/events", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestId, question, scope, marketContext, statementIds: selected.map((statement) => statement.id), approved: true }),
        });
        const body = await response.json() as { sets?: CandidateSet[]; error?: string };
        if (!response.ok || !body.sets) throw new Error(body.error ?? "Candidate extraction was interrupted. Check saved status before retrying.");
        merge(body.sets);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Candidate extraction was interrupted. Check saved status before retrying.");
      // A response can be lost after the server saved work. Read it before offering a new run.
      try { await retrieve(); } catch { /* The explicit Check saved status action remains available. */ }
    } finally { inFlight.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    queueMicrotask(() => {
      attempts.current = loadCandidateAttempts(storageKey);
      if (Object.keys(attempts.current).length) { setHasAttempts(true); setApproved(true); void check(); }
      else { setRecovering(false); if (autoStart) void find(); }
    });
    // Input is a fixed snapshot of one reading request, not changing page filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const running = sets?.some((set) => set.status === "running");
  useEffect(() => {
    if (!running || busy || error) return;
    const timer = setTimeout(() => void check(), 5000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, busy, error]);
  const unfinished = sets?.filter((set) => set.status === "unresolved" || set.status === "not_started") ?? [];

  return <section aria-label="Timeline candidates" className="mt-3 space-y-3 border-t border-line pt-3">
    <h3 className="font-medium">Timeline candidates</h3>
    <p role="status" aria-live="polite" className="text-xs text-ink-muted">{recovering ? "Checking saved candidate requests…" : busy ? "Finding or checking Timeline candidates. Saved proposals stay in the company review queue." : sets ? candidateResultSummary(sets) : hasAttempts ? "Saved status is not yet confirmed. Check saved status to recover this request." : "No extraction started."}</p>
    {storageWarning ? <p className="text-xs text-warning">This browser could not save the return reference. Results are still saved in each company review queue.</p> : null}
    {!sets && !hasAttempts && !recovering ? <>
      <p className="text-xs text-ink-muted">Reads these {statements.length} stored excerpts, not whole sources or current filters. Confidential AI extraction: up to $0.08 per organisation ({count} total; up to ${(count * 0.08).toFixed(2)}). No web search. Proposals are saved for review, never automatically accepted.</p>
      <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />Approve candidate extraction for this selection</label>
      <Button variant="outlined" disabled={!approved || busy || !statements.length} onClick={() => void find()}>{busy ? "Finding Timeline candidates…" : error ? "Retry finding candidates" : "Find timeline candidates"}</Button>
    </> : <p className="text-xs text-ink-muted">Only accepted events appear on Timeline by default. Leaving this panel does not accept anything.</p>}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    {hasAttempts ? <Button variant="text" disabled={busy} onClick={() => void check()}>Check saved status</Button> : null}
    {unfinished.length ? <Button variant="outlined" disabled={busy || Boolean(error)} onClick={() => void find()}>{`Continue ${unfinished.length} unfinished ${unfinished.length === 1 ? "organisation" : "organisations"} · up to $${(unfinished.length * 0.08).toFixed(2)}`}</Button> : null}
    {sets?.map((set) => <div key={set.companyId} className="space-y-2">
      <p className="text-xs font-medium">{statements.find((statement) => statement.companyId === set.companyId)?.companyName}: {set.candidates.length} saved {set.candidates.length === 1 ? "candidate" : "candidates"} · review status below</p>
      {set.operationId ? <Link prefetch={false} className="inline-flex min-h-6 items-center text-xs text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(set.companyId)}?event=${encodeURIComponent(set.candidates.find((candidate) => candidate.state === "proposed")?.operationId ?? set.operationId)}#profile-review`}>{set.candidates.some((candidate) => candidate.state === "proposed") ? "Saved for review · open company queue" : "Open company review queue"}</Link> : null}
      {set.status === "running" ? <p className="text-xs">Extraction is still running. This panel checks its saved status automatically.</p> : null}
      {set.status === "not_started" ? <p className="text-xs">No saved run found for this organisation. Continue unfinished organisations to resume the approved selection.</p> : null}
      {set.status === "unresolved" ? <p role="alert" className="text-xs text-danger">{unresolvedHint(set.reason)?.message ?? set.reason}{unresolvedHint(set.reason)?.fix ? <> <Link prefetch={false} className="underline" href={unresolvedHint(set.reason)!.fix!.href}>{unresolvedHint(set.reason)!.fix!.label} →</Link></> : null} Nothing was saved from this attempt. Saved review decisions are shown below. Continue unfinished organisations to try this extraction again.</p> : null}
      {set.status === "none" ? <p className="text-xs">No new supported dated events. Existing proposals/accepted events are not duplicated.</p> : null}
      {set.rejections.map((rejection, index) => <p className="text-xs text-warning" key={index}>{rejection.code === "INVALID_DATE" || rejection.code === "DATE_NOT_IN_EVIDENCE" ? "Needs date — " : "Not proposed — "}{rejection.message} Not eligible for acceptance.{rejection.existingEventId ? <> <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline&scope=${encodeURIComponent(set.companyId)}&state=all&event=${encodeURIComponent(rejection.existingEventId)}`}>Inspect existing event</Link></> : null}</p>)}
      {[...set.candidates].sort((a, b) => Number(b.state === "proposed") - Number(a.state === "proposed")).map((candidate) => <CandidateReview key={`${candidate.id}:${candidate.state}`} candidate={candidate} checking={busy} scope={scope} onSaved={() => void check()} />)}
    </div>)}
    {needsDate.length ? <details className="text-xs"><summary>Needs date · {needsDate.length} excerpt(s) without a stated year</summary><p>These are source excerpts, not accepted events. Find a source that resolves the occurrence date/year and select it for reading before proposing again. Never substitute the retrieval date.</p>{needsDate.map((statement) => <blockquote key={statement.id} className="my-2 border-l-2 border-line pl-2">{statement.text} <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${statement.evidenceId}`}>Source</Link></blockquote>)}</details> : null}
  </section>;
}

export function CandidateReview({ candidate, scope, onSaved, checking = false }: { candidate: CiEvent; scope?: string; onSaved?: () => void; checking?: boolean }) {
  const [reviewing, setReviewing] = useState(false);
  const box = useRef<HTMLElement>(null);
  const acted = useRef(false);
  const [description, setDescription] = useState(candidate.description);
  const [date, setDate] = useState(candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate);
  const [precision, setPrecision] = useState(candidate.datePrecision);
  const [type, setType] = useState(candidate.eventType);
  const [reason, setReason] = useState<CiRejectionReason>("irrelevant");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ state: "accepted" | "rejected"; id: string } | null>(candidate.state === "proposed" ? null : { state: candidate.state, id: candidate.id });
  const [error, setError] = useState<string | null>(null);
  // Keep keyboard focus where the person is working: into the form when it opens, back to its button when it
  // closes without a decision, and onto the saved outcome after one (the control that held focus is gone).
  useEffect(() => {
    // Re-focus for a few seconds after a decision, since the re-read can remount the card more than once.
    const remountedAfterDecision = focusOutcomeFor?.id === candidate.id && focusOutcomeFor.until > Date.now() && result !== null;
    if (!acted.current && !remountedAfterDecision) return;
    box.current?.querySelector<HTMLElement>(reviewing ? "[data-review-field]" : result ? "[data-review-status]" : "[data-review-open]")?.focus();
  }, [reviewing, result, candidate.id]);
  const changed = description.trim() !== candidate.description || date !== (candidate.datePrecision === "month" ? candidate.eventDate.slice(0, 7) : candidate.eventDate) || precision !== candidate.datePrecision || type !== candidate.eventType;
  const displayed = result?.state === "accepted" ? { ...candidate, description, eventDate: normalizeEventDate(date, precision) ?? candidate.eventDate, datePrecision: precision, eventType: type } : candidate;
  const timelineScope = candidate.companyCategory === "industry_governance" ? scope : candidate.companyId;

  async function decide(reject = false) {
    if (busy || checking) return;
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
      focusOutcomeFor = { id: candidate.id, until: Date.now() + 4000 };
      setResult({ state: reject ? "rejected" : "accepted", id });
      setReviewing(false);
      onSaved?.();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Review failed; open the queue to check its state."); onSaved?.(); }
    finally { setBusy(false); }
  }
  return <article ref={box} className="space-y-2 rounded border border-line bg-surface p-3">
    <p className="font-medium">{displayed.description}</p>
    <p className="text-xs">{displayed.companyName} · {CI_EVENT_TYPE_LABELS[displayed.eventType]} · {formatEventDate(displayed)} ({displayed.datePrecision} precision){displayed.eventDate > new Date().toISOString().slice(0, 10) ? " · Future / scheduled, not yet occurred" : ""}</p>
    {candidate.companyCategory === "industry_governance" ? <p className="text-xs text-ink-muted">Regulatory market context · no applicability to selected companies inferred.</p> : null}
    {candidate.context ? <p className="text-xs">{candidate.context}</p> : null}
    <p className="text-xs text-ink-muted">Rationale: {candidate.rationale || "No rationale supplied."}{candidate.state === "proposed" && !result ? " Verify occurrence vs publication/effective date and any ambiguity before acceptance." : ""}</p>
    {candidate.citations.map((citation, index) => <blockquote key={index} className="border-l-2 border-line pl-2 text-xs">{citation.excerpt} <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${citation.evidenceId}`}>Source · {citation.evidenceTitle ?? "captured evidence"}</Link></blockquote>)}
    {!result ? <p className="text-xs text-ink-muted">Proposed · not on Timeline yet</p> : null}
    {result ? <p role="status" tabIndex={-1} data-review-status className="text-xs">{result.state === "accepted" ? <>Accepted · <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline${timelineScope ? `&scope=${encodeURIComponent(timelineScope)}` : ""}&event=${encodeURIComponent(result.id)}${candidate.companyCategory === "industry_governance" ? "&market=1" : ""}&returnTo=${encodeURIComponent(`/exploration${scope ? `?scope=${encodeURIComponent(scope)}` : ""}`)}`}>View accepted event on Timeline</Link></> : "Rejected: not on the Timeline. The decision is kept in history."}</p> : candidate.companyArchived ? <p className="text-xs">This organisation is archived. Restore it before reviewing candidates.</p> : reviewing ? <div className="space-y-2">
      <label className="block text-xs">Description<input data-review-field className="mt-1 w-full rounded border border-line bg-surface p-1" value={description} maxLength={140} disabled={busy || checking} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="block text-xs">Event type<select className="mt-1 w-full rounded border border-line bg-surface p-1" value={type} disabled={busy || checking} onChange={(event) => { const found = CI_EVENT_TYPES.find((item) => item === event.target.value); if (found) setType(found); }}>{CI_EVENT_TYPES.map((item) => <option key={item} value={item}>{CI_EVENT_TYPE_LABELS[item]}</option>)}</select></label>
      <label className="block text-xs">Date precision<select className="ml-2 rounded border border-line bg-surface p-1" value={precision} disabled={busy || checking} onChange={(event) => { const next = event.target.value === "month" ? "month" : "day"; setPrecision(next); if (next === "month") setDate((current) => current.slice(0, 7)); }}><option value="day">Day</option><option value="month">Month</option></select></label>
      <label className="block text-xs">Occurrence / effective date (not retrieved date)<input type={precision === "month" ? "month" : "date"} className="mt-1 w-full rounded border border-line bg-surface p-1" value={date} disabled={busy || checking} onChange={(event) => setDate(event.target.value)} /></label>
      <p className="text-xs">Date corrections must be supported by a cited excerpt. Month-only evidence cannot be promoted to a specific day.</p>
      <div className="flex flex-wrap gap-1"><Button disabled={busy || checking || !description.trim() || !date} onClick={() => { acted.current = true; void decide(); }}>{busy ? "Saving…" : "Confirm add to Timeline"}</Button><Button variant="text" disabled={busy || checking} onClick={() => { acted.current = true; setReviewing(false); }}>Cancel · keep for review</Button></div>
    </div> : <Button variant="outlined" data-review-open disabled={busy || checking} onClick={() => { acted.current = true; setReviewing(true); }}>Add to Timeline · review</Button>}
    {!result && !candidate.companyArchived ? <div className="flex flex-wrap items-center gap-2"><span className="text-xs">Reason if rejecting:</span><select aria-label="Rejection reason" className="min-w-0 max-w-full rounded border border-line bg-surface p-1 text-xs" disabled={busy || checking} value={reason} onChange={(event) => { const found = CI_REJECTION_REASONS.find(([code]) => code === event.target.value); if (found) setReason(found[0]); }}>{CI_REJECTION_REASONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select><Button variant="text" disabled={busy || checking} onClick={() => { acted.current = true; void decide(true); }}>Reject candidate</Button></div> : null}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
  </article>;
}
