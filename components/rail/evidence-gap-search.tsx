"use client";

import { useState } from "react";
import type { GapSearchResults, ReadingCaptureDraft } from "../../lib/competitive-intelligence/gap-search";
import type { Statement, StatementSource } from "../../lib/statements";
import { Button, Card } from "./primitives";
import { Modal } from "./interactive";

export function EvidenceGapSearch({ companies, scope, marketContext = true, initialQuestion, onCaptured, onClose }: {
  companies: { id: string; name: string }[];
  scope?: string;
  marketContext?: boolean;
  initialQuestion: string;
  onCaptured: (sources: StatementSource[], statements: Statement[]) => void;
  onClose: () => void;
}) {
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0].id : "");
  const [question, setQuestion] = useState(initialQuestion.slice(0, 300));
  const [approved, setApproved] = useState(false);
  const [results, setResults] = useState<GapSearchResults | null>(null);
  const [draft, setDraft] = useState<ReadingCaptureDraft | null>(null);
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; statements: number } | null>(null);

  async function post<T>(body: Record<string, unknown>): Promise<T> {
    const response = await fetch("/api/v1/competitive-intelligence/reading-search", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope, marketContext, ...body }),
    });
    const value = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(value.error ?? "The request failed. Nothing was added; retry.");
    return value;
  }

  async function search() {
    setBusy(true); setError(null); setResults(null); setSaved(null);
    try {
      const result = await post<GapSearchResults>({ action: "search", companyId, question, approved });
      if (!Array.isArray(result.sources)) throw new Error("The search response was invalid. Retry; nothing was captured.");
      setResults(result);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Search failed. Retry."); }
    finally { setBusy(false); }
  }

  async function prepare(url: string) {
    if (!results) return;
    setBusy(true); setError(null); setShare(false); setSaved(null);
    try {
      const value = await post<{ draft: ReadingCaptureDraft }>({ action: "prepare", companyId: results.companyId, url });
      if (!value.draft?.content || !value.draft?.originalUrl) throw new Error("The page did not provide reviewable text. Nothing was captured.");
      setDraft(value.draft);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Page collection failed. Retry or choose another source."); }
    finally { setBusy(false); }
  }

  async function capture() {
    if (!draft) return;
    setBusy(true); setError(null);
    try {
      const value = await post<{ evidenceId: string; sources: StatementSource[]; statements: Statement[] }>({ ...draft, action: "capture", shareWithDataset: share });
      if (!value.evidenceId || !Array.isArray(value.sources) || !Array.isArray(value.statements)) throw new Error("Capture outcome could not be verified. Check Dataset before retrying.");
      onCaptured(value.sources, value.statements);
      setSaved({ id: value.evidenceId, statements: value.statements.length }); setDraft(null); setShare(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Capture failed. Your review is unchanged; retry."); }
    finally { setBusy(false); }
  }

  return (
    <Card title="Fill an evidence gap">
      <p className="mb-3 text-sm text-ink-muted">Only your reviewed public query and company name/website go to search—not stored excerpts or chat history. Remove private details from the suggested query before approving. Results are uncaptured leads, not evidence for an answer.</p>
      <label className="mb-2 block text-sm">Search company
        <select aria-label="Search company" disabled={busy} value={companyId} onChange={(event) => { setCompanyId(event.target.value); setApproved(false); }} className="mt-1 block w-full rounded border border-line-strong bg-surface p-2">
          <option value="">Choose a company in scope</option>
          {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
        </select>
      </label>
      <label className="block text-sm">Public search question
        <textarea aria-label="Public search question" disabled={busy} maxLength={300} value={question} onChange={(event) => { setQuestion(event.target.value); setApproved(false); }} className="mt-1 block w-full rounded border border-line-strong bg-surface p-2" />
      </label>
      <p className="my-2 text-xs text-ink-muted">Uses configured Tavily search (one advanced query) or OpenAI web search when Tavily is not configured (up to six tool calls). Provider charges apply and are tracked in Dashboards; this search path has no per-task dollar cap. No automatic retry, search or capture. Public page review uses direct collection, not paid rendering. Publication dates are unknown until verified; search time is not publication time.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />I approve sending this public query and company details to the configured search provider and incurring its charges.</label>
      <div className="my-3 flex flex-wrap gap-2">
        <Button disabled={busy || !approved || !companyId || !question.trim()} onClick={() => void search()}>{busy ? "Working…" : "Search public sources"}</Button>
        <Button variant="text" disabled={busy} onClick={onClose}>Close search</Button>
      </div>
      {error ? <p role="alert" className="my-2 text-sm text-danger">{error}</p> : null}
      {results ? <section aria-label="Uncaptured search results">
        <p className="text-sm text-ink-muted">Uncaptured results for {results.companyName} · “{results.question}” · searched {results.searchedAt} via {results.provider}. These are not included in chat input.</p>
        {!results.sources.length ? <p role="status">No usable results. Edit the query or retry; nothing was captured.</p> : null}
        <ul className="divide-y divide-line">{results.sources.map((source) => <li key={source.url} className="space-y-2 py-3 text-sm">
          <a href={source.url} target="_blank" rel="noreferrer" className="break-words text-brand-ink underline">{source.title || source.url}</a>
          {source.official ? <span className="ml-2 rounded bg-brand-tint px-1.5 py-0.5 text-xs text-ink-muted">Company website</span> : null}
          {source.snippet ? <p className="text-xs text-ink-muted">{source.snippet}</p> : null}
          <p className="break-all text-xs text-ink-muted">{source.url} · Publication date not verified</p>
          <Button variant="outlined" disabled={busy} onClick={() => void prepare(source.url)}>Review page for capture</Button>
        </li>)}</ul>
      </section> : null}
      {saved ? <p role="status" className="text-sm">
        {saved.statements ? `Reviewed source added to the reading selection with ${saved.statements} eligible Statements derived from stored text, not AI paraphrases. Check coverage before asking again. ` : "Source captured, but no eligible sentence excerpts were found. Open the evidence to inspect its text; no AI reading has run. "}
        <a className="text-brand-ink underline" href="#evidence-reading">Return to cited reading</a>{" · "}<a className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${encodeURIComponent(saved.id)}`}>Open captured evidence</a>
      </p> : null}
      {draft ? <Modal open wide title="Review public source before capture" onClose={() => { if (!busy) { setDraft(null); setShare(false); } }} footer={<>
        <Button variant="text" disabled={busy} onClick={() => { setDraft(null); setShare(false); }}>Discard capture</Button>
        <Button disabled={busy || !share || !draft.title.trim() || !draft.content.trim()} onClick={() => void capture()}>{busy ? "Adding…" : "Add reviewed source"}</Button>
      </>}>
        <p className="mb-2 break-all text-sm">Source: {draft.originalUrl}</p>
        <p className="mb-3 text-xs text-ink-muted">Retrieved {draft.retrievedAt}. Publication date unknown. No evidence has been stored yet. Text is deterministically extracted from this page; the search provider&apos;s summary is never saved as the source. Adding preserves the reviewed text and URL, not a binary snapshot or monitoring schedule.</p>
        <label className="block text-sm">Source title<input aria-label="Source title" disabled={busy} maxLength={300} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className="my-2 block w-full rounded border border-line-strong bg-surface p-2" /></label>
        <label className="block text-sm">Reviewed source text<textarea aria-label="Reviewed source text" disabled={busy} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} className="my-2 min-h-64 w-full rounded border border-line-strong bg-surface p-2" /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} />Add this reviewed public text to the app dataset, visible to people with app access and available to explicitly requested AI reading. No accepted claim or Timeline event is created.</label>
        {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
      </Modal> : null}
    </Card>
  );
}
