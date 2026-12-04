"use client";

import { useEffect, useRef, useState } from "react";
import { browserSessionStore } from "../../lib/ask-session";
import { WorkingContextLink } from "./working-context-link";

type Doc = {
  url: string; title: string; assetLabel: string; kind: "file" | "landing"; linkText: string;
  state: "available" | "captured"; evidenceId?: string;
};
type Outcome = { status: "not_started" | "running" | "stale" | "failed" | "blocked" | "captured" | "already_captured"; evidenceId: string | null; message: string; duplicate?: boolean };

const keyOf = (evidenceId: string, url: string) => `doc-capture:v1:${evidenceId}:${url}`;
const readId = (evidenceId: string, url: string) => { try { return browserSessionStore()?.getItem(keyOf(evidenceId, url)) ?? null; } catch { return null; } };
const saveId = (evidenceId: string, url: string, id: string) => { try { browserSessionStore()?.setItem(keyOf(evidenceId, url), id); } catch { /* the saved outcome on the server still answers */ } };

/**
 * Documents a captured page links to ("Download case study"). Nothing is fetched until the person
 * chooses Capture document; a landing link that may sit behind a form is not captured at all and says what to do.
 * Each capture keeps its request reference, so a lost response or a refresh reads the saved outcome.
 */
export function LinkedDocumentsPanel({ evidenceId, returnHref }: { evidenceId: string; returnHref?: string }) {
  const [documents, setDocuments] = useState<Doc[] | null>(null);
  const [archived, setArchived] = useState(false);

  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const response = await fetch(`/api/v1/competitive-intelligence/evidence/${encodeURIComponent(evidenceId)}/documents`, { cache: "no-store" });
        if (!live) return;
        if (!response.ok) { setDocuments([]); return; }
        const body = await response.json() as { documents: Doc[]; archived?: boolean };
        if (!live) return;
        setDocuments(body.documents);
        setArchived(Boolean(body.archived));
      } catch { if (live) setDocuments([]); }
    })();
    return () => { live = false; };
  }, [evidenceId, version]);

  if (!documents?.length) return null;
  return (
    <section aria-label="Documents this page links to" className="space-y-2 rounded border border-line p-3 text-sm">
      <h3 className="font-medium text-ink">Documents this page links to</h3>
      <p className="text-xs text-ink-muted">Nothing is captured until you choose it. Capturing saves the file&apos;s text as evidence, with this page as where it was found.</p>
      <ul className="divide-y divide-line">
        {documents.map((document) => <DocumentRow key={document.url} evidenceId={evidenceId} document={document} archived={archived} returnHref={returnHref} onChanged={() => setVersion((current) => current + 1)} />)}
      </ul>
    </section>
  );
}

function DocumentRow({ evidenceId, document, archived, returnHref, onChanged }: { evidenceId: string; document: Doc; archived: boolean; returnHref?: string; onChanged: () => void }) {
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [watch, setWatch] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const base = `/api/v1/competitive-intelligence/evidence/${encodeURIComponent(evidenceId)}/documents`;

  async function status(id: string): Promise<Outcome | null> {
    try {
      const response = await fetch(`${base}?requestId=${encodeURIComponent(id)}&url=${encodeURIComponent(document.url)}`, { cache: "no-store" });
      return response.ok ? await response.json() as Outcome : null;
    } catch { return null; }
  }

  useEffect(() => {
    const id = watch ?? (document.kind === "file" && document.state === "available" ? readId(evidenceId, document.url) : null);
    if (!id) return;
    let live = true;
    const tick = async () => {
      const result = await status(id);
      if (!live) return;
      if (!result) { setOutcome({ status: "failed", evidenceId: null, message: "The saved capture status could not be read." }); return; }
      if (result.status === "not_started") { setOutcome(null); return; }
      setOutcome(result);
      if (result.status === "running") timer.current = setTimeout(() => void tick(), 5000);
      else onChanged();
    };
    void tick();
    return () => { live = false; if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status only closes over stable props
  }, [watch, evidenceId, document.url, document.kind, document.state]);

  async function capture() {
    setPending(true); setOutcome(null);
    try {
      const prior = readId(evidenceId, document.url);
      const known = prior ? await status(prior) : null;
      if (prior && known?.status === "running") { setOutcome(known); setWatch(prior); return; }
      // Reuse the reference only when the server never saw it (a lost request); otherwise this is a new attempt.
      const id = prior && known?.status === "not_started" ? prior : crypto.randomUUID();
      saveId(evidenceId, document.url, id);
      try {
        const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: document.url, requestId: id }) });
        const body = await response.json() as Partial<Outcome> & { error?: string };
        if (!response.ok) { setOutcome({ status: "failed", evidenceId: null, message: body.error ?? "The document could not be captured." }); return; }
        const result = body as Outcome;
        setOutcome(result);
        if (result.status === "running") setWatch(id); else onChanged();
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") setOutcome({ status: "failed", evidenceId: null, message: "The request did not complete and nothing was saved. Try again." });
        else { setOutcome(recovered); if (recovered.status === "running") setWatch(id); else onChanged(); }
      }
    } finally { setPending(false); }
  }

  const failed = outcome && (outcome.status === "failed" || outcome.status === "blocked" || outcome.status === "stale");
  const done = outcome && (outcome.status === "captured" || outcome.status === "already_captured");
  const evidenceHref = (id: string) => `/competitive-intelligence/evidence/${encodeURIComponent(id)}`;
  return (
    <li className="space-y-1 py-2 first:pt-0 last:pb-0">
      <p className="font-medium text-ink [overflow-wrap:anywhere]">{document.title} <span className="text-xs font-normal text-ink-muted">· {document.assetLabel}{document.kind === "file" ? " · PDF" : ""}</span></p>
      <p className="text-xs text-ink-muted [overflow-wrap:anywhere]">Link text on the page: “{document.linkText}”</p>
      {document.state === "captured" && document.evidenceId ? (
        <p className="text-xs">Already captured. <WorkingContextLink prefetch={false} className="text-brand-ink underline" href={evidenceHref(document.evidenceId)} currentHref={returnHref}>Open the captured evidence →</WorkingContextLink></p>
      ) : document.kind === "landing" ? (
        <p className="text-xs text-ink-muted">
          This link leads to a page, which may ask for a sign-up form, so it is not captured automatically.{" "}
          <a className="text-brand-ink underline" href={document.url} target="_blank" rel="noreferrer noopener">Open the page ↗</a>
          {" "}If it offers the file, download it and add it in <WorkingContextLink prefetch={false} className="text-brand-ink underline" href="/dataset?tab=files">Files</WorkingContextLink>.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button type="button" className="rounded border border-line px-3 py-1.5 text-sm hover:bg-subtle disabled:opacity-50" disabled={pending || archived || outcome?.status === "running"} onClick={() => void capture()}>
            {pending ? "Capturing…" : outcome?.status === "running" ? "Capturing, checking status…" : failed ? "Capture again" : "Capture document"}
          </button>
          <a className="text-brand-ink underline" href={document.url} target="_blank" rel="noreferrer noopener">Open original ↗</a>
          {archived ? <span className="text-ink-muted">This organisation is archived, so evidence cannot be added.</span> : null}
        </div>
      )}
      <p role="status" aria-live="polite" className={`text-xs ${failed ? "text-danger" : "text-ink-muted"}`}>
        {outcome?.status === "running" ? "Capture is running. This page checks every five seconds."
          : done && outcome.evidenceId ? <>{outcome.message} <WorkingContextLink prefetch={false} className="text-brand-ink underline" href={evidenceHref(outcome.evidenceId)} currentHref={returnHref}>Open the captured evidence →</WorkingContextLink></>
          : outcome ? outcome.message : ""}
      </p>
    </li>
  );
}
