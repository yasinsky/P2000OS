"use client";

import { useEffect, useRef, useState } from "react";
import { BACKFILL_MONTHS } from "../../lib/competitive-intelligence/backfill";
import { browserSessionStore } from "../../lib/ask-session";
import { WorkingContextLink } from "./working-context-link";

type Preview = { total: number; batch: number };
type Outcome = { status: "not_started" | "running" | "stale" | "failed" | "succeeded" | "partial"; captured: number; failed: number; message: string };

const storageKey = (sourceId: string) => `backfill-source:v1:${sourceId}`;
const readId = (sourceId: string) => { try { return browserSessionStore()?.getItem(storageKey(sourceId)) ?? null; } catch { return null; } };
const saveId = (sourceId: string, id: string) => { try { browserSessionStore()?.setItem(storageKey(sourceId), id); } catch { /* the server outcome is still authoritative */ } };

// Counts first, because each page uses a capture credit; capturing takes a second click.
// The capture saves its request reference first, so a lost response or a refresh reads the saved
// counts instead of running (and spending credits) again.
export function BackfillButton({ sourceId }: { sourceId: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);
  const [watch, setWatch] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endpoint = `/api/v1/competitive-intelligence/sources/${sourceId}/backfill`;

  async function status(id: string): Promise<Outcome | null> {
    try {
      const response = await fetch(`${endpoint}?requestId=${encodeURIComponent(id)}`, { cache: "no-store" });
      return response.ok ? await response.json() as Outcome : null;
    } catch { return null; }
  }

  useEffect(() => {
    const id = watch ?? readId(sourceId);
    if (!id) return;
    let live = true;
    const tick = async () => {
      const result = await status(id);
      if (!live) return;
      if (!result) { setOutcome({ status: "failed", captured: 0, failed: 0, message: "The saved backfill status could not be read." }); return; }
      if (result.status === "not_started") { setOutcome(null); return; }
      setOutcome(result);
      if (result.status === "running") timer.current = setTimeout(() => void tick(), 5000);
    };
    void tick();
    return () => { live = false; if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status only closes over the stable endpoint
  }, [watch, sourceId]);

  async function post(run: boolean) {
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
      const prior = readId(sourceId);
      const known = prior ? await status(prior) : null;
      if (prior && known?.status === "running") { setPreview(null); setOutcome(known); setWatch(prior); return; }
      // Reuse the reference only when the server never saw it (a lost request); otherwise this is a new run.
      const id = prior && known?.status === "not_started" ? prior : crypto.randomUUID();
      saveId(sourceId, id);
      setPreview(null);
      try {
        const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run: true, requestId: id }) });
        const body = await response.json() as Partial<Outcome> & { captured?: number; failed?: number; error?: string };
        if (!response.ok) { setOutcome({ status: "failed", captured: 0, failed: 0, message: body.error ?? "History could not be captured." }); return; }
        if (body.status === "running") { setOutcome({ status: "running", captured: 0, failed: 0, message: "" }); setWatch(id); return; }
        const failed = body.failed ?? 0;
        setOutcome({ status: body.status ?? (failed ? "partial" : "succeeded"), captured: body.captured ?? 0, failed, message: body.message ?? "" });
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") setOutcome({ status: "failed", captured: 0, failed: 0, message: "The request did not complete and nothing was saved. Try again." });
        else { setOutcome(recovered); if (recovered.status === "running") setWatch(id); }
      }
    } catch (e) { setNote(e instanceof Error ? e.message : "History could not be checked."); } finally { setPending(false); }
  }

  const failed = outcome && (outcome.status === "failed" || outcome.status === "stale");
  return (
    <div className="mt-1 max-w-48 space-y-1 text-xs">
      {preview ? (
        <>
          <p className="text-ink-muted">{preview.total} dated pages found. This run captures {preview.batch}, using up to {preview.batch} capture credits.</p>
          <button type="button" disabled={pending} onClick={() => void post(true)} className="text-brand-ink underline disabled:opacity-50">Capture {preview.batch}</button>
        </>
      ) : <button type="button" disabled={pending || outcome?.status === "running"} onClick={() => void post(false)} className="text-brand-ink underline disabled:opacity-50">{pending ? "Working…" : outcome?.status === "running" ? "Capturing…" : "Fill history"}</button>}
      <p role="status" aria-live="polite" className={failed ? "text-danger" : "text-ink-muted"}>
        {outcome?.status === "running" ? "Backfill is running. This page checks every five seconds."
          : outcome && (outcome.status === "succeeded" || outcome.status === "partial") ? <>{outcome.captured} {outcome.captured === 1 ? "page" : "pages"} added{outcome.failed ? `, ${outcome.failed} could not be read` : ""}. They are filed at the next daily run. <WorkingContextLink prefetch={false} className="text-brand-ink underline" href="/dataset?tab=files">Open files →</WorkingContextLink></>
          : outcome ? outcome.message
          : note}
      </p>
    </div>
  );
}
