"use client";

import { useEffect, useRef, useState } from "react";
import { BACKFILL_MONTHS } from "../../lib/competitive-intelligence/backfill";

type Preview = { total: number; batch: number };

// Counts first, because each page uses a capture credit; capturing takes a second click.
export function BackfillButton({ sourceId }: { sourceId: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // The button that was pressed is replaced by the next step; keep focus on that step (or on the outcome).
  useEffect(() => {
    if (!moved.current) return;
    box.current?.querySelector<HTMLElement>(preview ? "[data-backfill-run]" : note ? "[data-backfill-note]" : "[data-backfill-check]")?.focus();
  }, [preview, note]);
  const endpoint = `/api/v1/competitive-intelligence/sources/${sourceId}/backfill`;

  async function post(run: boolean) {
    moved.current = true;
    setPending(true); setNote(null);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run }) });
      const body = await response.json() as Preview & { captured?: number; failed?: number; error?: string };
      if (!response.ok) throw new Error(body.error ?? "History could not be checked.");
      if (run) {
        setPreview(null);
        setNote(`${body.captured ?? 0} pages added${body.failed ? `, ${body.failed} failed` : ""}. They are filed at the next daily run.`);
      } else if (body.total) setPreview(body);
      else setNote(`No dated pages from the last ${BACKFILL_MONTHS} months were found. This site may publish no feed or sitemap dates; upload older material by hand.`);
    } catch (e) { setNote(e instanceof Error ? e.message : "History could not be checked."); } finally { setPending(false); }
  }

  return (
    <div ref={box} className="mt-1 max-w-48 space-y-1 text-xs">
      {preview ? (
        <>
          <p role="status" className="text-ink-muted">{preview.total} dated pages found. This run captures {preview.batch}, using up to {preview.batch} capture credits.</p>
          <button type="button" disabled={pending} onClick={() => void post(true)} data-backfill-run className="text-brand-ink underline disabled:opacity-50">Capture {preview.batch}</button>
        </>
      ) : <button type="button" disabled={pending} onClick={() => void post(false)} data-backfill-check className="text-brand-ink underline disabled:opacity-50">{pending ? "Checking…" : "Fill history"}</button>}
      {note ? <p role="status" tabIndex={-1} data-backfill-note className="text-ink-muted">{note}</p> : null}
    </div>
  );
}
