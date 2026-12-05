"use client";

import { useEffect, useRef, useState } from "react";
import { BACKFILL_MONTHS } from "../../lib/competitive-intelligence/backfill";
import { browserSessionStore } from "../../lib/ask-session";
import { chooseRequestId, savedRequestStore } from "../../lib/saved-request";
import { useRequestWatch } from "./use-request-watch";
import { WorkingContextLink } from "./working-context-link";

type Preview = { total: number; batch: number };
type Outcome = { status: "not_started" | "running" | "stale" | "failed" | "succeeded" | "partial"; captured: number; failed: number; message: string };

const saved = savedRequestStore("backfill-source:v1:", browserSessionStore);

// Counts first, because each page uses a capture credit; capturing takes a second click.
// The capture saves its request reference first, so a lost response or a refresh reads the saved
// counts instead of running (and spending credits) again.
export function BackfillButton({ sourceId }: { sourceId: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // The pressed button is replaced by the next step; keep keyboard focus on that step (or on the outcome).
  useEffect(() => {
    if (!moved.current) return;
    box.current?.querySelector<HTMLElement>(preview ? "[data-backfill-run]" : "[data-backfill-note]")?.focus();
  }, [preview, outcome, note]);
  const endpoint = `/api/v1/competitive-intelligence/sources/${sourceId}/backfill`;

  async function status(id: string): Promise<Outcome | null> {
    try {
      const response = await fetch(`${endpoint}?requestId=${encodeURIComponent(id)}`, { cache: "no-store" });
      return response.ok ? await response.json() as Outcome : null;
    } catch { return null; }
  }

  const watch = useRequestWatch<Outcome>({
    key: sourceId, readStored: () => saved.read(sourceId), fetchStatus: status,
    onStatus: (result) => setOutcome(!result ? { status: "failed", captured: 0, failed: 0, message: "The saved backfill status could not be read." } : result.status === "not_started" ? null : result),
  });

  async function post(run: boolean) {
    moved.current = true;
    setPending(true); setNote(null); setOutcome(null);
    try {
      if (!run) {
        const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run: false }) });
        const body = await response.json() as Preview & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "History could not be checked.");
        if (body.total) setPreview(body);
        else setNote(`No dated pages from the last ${BACKFILL_MONTHS} months were found. This site may publish no feed or sitemap dates; upload older material by hand.`);
        return;
      }
      const prior = saved.read(sourceId);
      const known = prior ? await status(prior) : null;
      if (prior && known?.status === "running") { setPreview(null); setOutcome(known); watch(prior); return; }
      const id = chooseRequestId(prior, known?.status, () => crypto.randomUUID());
      saved.save(sourceId, id);
      setPreview(null);
      try {
        const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run: true, requestId: id }) });
        const body = await response.json() as Partial<Outcome> & { captured?: number; failed?: number; error?: string };
        if (!response.ok) { setOutcome({ status: "failed", captured: 0, failed: 0, message: body.error ?? "History could not be captured." }); return; }
        if (body.status === "running") { setOutcome({ status: "running", captured: 0, failed: 0, message: "" }); watch(id); return; }
        const failed = body.failed ?? 0;
        setOutcome({ status: body.status ?? (failed ? "partial" : "succeeded"), captured: body.captured ?? 0, failed, message: body.message ?? "" });
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") setOutcome({ status: "failed", captured: 0, failed: 0, message: "The request did not complete and nothing was saved. Try again." });
        else { setOutcome(recovered); if (recovered.status === "running") watch(id); }
      }
    } catch (e) { setNote(e instanceof Error ? e.message : "History could not be checked."); } finally { setPending(false); }
  }

  const failed = outcome && (outcome.status === "failed" || outcome.status === "stale");
  return (
    <div ref={box} className="mt-1 max-w-48 space-y-1 text-xs">
      {preview ? (
        <>
          <p role="status" className="text-ink-muted">{preview.total} dated pages found. This run captures {preview.batch}, using up to {preview.batch} capture credits.</p>
          <button type="button" disabled={pending} onClick={() => void post(true)} data-backfill-run className="text-brand-ink underline disabled:opacity-50">Capture {preview.batch}</button>
        </>
      ) : <button type="button" disabled={pending || outcome?.status === "running"} onClick={() => void post(false)} className="text-brand-ink underline disabled:opacity-50">{pending ? "Working…" : outcome?.status === "running" ? "Capturing…" : "Fill history"}</button>}
      <p role="status" aria-live="polite" tabIndex={-1} data-backfill-note className={failed ? "text-danger" : "text-ink-muted"}>
        {outcome?.status === "running" ? "Backfill is running. This page checks every five seconds."
          : outcome && (outcome.status === "succeeded" || outcome.status === "partial") ? <>{outcome.captured} {outcome.captured === 1 ? "page" : "pages"} added{outcome.failed ? `, ${outcome.failed} could not be read` : ""}. They are filed at the next daily run. <WorkingContextLink prefetch={false} className="text-brand-ink underline" href="/dataset?tab=files">Open files →</WorkingContextLink></>
          : outcome ? outcome.message
          : note}
      </p>
    </div>
  );
}
