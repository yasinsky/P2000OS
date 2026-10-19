"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CI_APPEARANCE_ROLES, CI_EVENT_TYPES, CI_EVENT_TYPE_LABELS, type CiEventType } from "../../../lib/competitive-intelligence/events";
import { StatusMessage } from "../../competitive-intelligence-actions";

const field = "mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink";

/**
 * Manual event entry on the company page. The note on where the event comes from is
 * required, so no event exists without provenance. An optional public URL is collected
 * through the normal collector and cited.
 */
export function ManualEventForm({ companyId, regulator = false }: { companyId: string; regulator?: boolean }) {
  const [precision, setPrecision] = useState<"day" | "month">("day");
  const [date, setDate] = useState("");
  const [type, setType] = useState<CiEventType>(regulator ? "regulation_published" : "release");
  const [role, setRole] = useState("");
  const [description, setDescription] = useState("");
  const [context, setContext] = useState("");
  const [note, setNote] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [quote, setQuote] = useState("");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "error">("success");
  function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/v1/competitive-intelligence/companies/${companyId}/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            eventDate: date, datePrecision: precision, eventType: type, appearanceRole: role || null,
            description, context: context || null, manualNote: note, sourceUrl: sourceUrl || null, quote: quote || null,
          }),
        });
        const result = await response.json() as { error?: string; warning?: string | null; event?: { citations: unknown[] } };
        if (!response.ok) throw new Error(result.error ?? "The event could not be saved.");
        setTone("success");
        setMessage(result.warning ?? (result.event?.citations.length ? "Event saved with the collected page as its citation." : "Event saved and shown on the timeline."));
        setDescription(""); setContext(""); setNote(""); setSourceUrl(""); setQuote("");
        router.refresh();
      } catch (error) {
        setTone("error");
        setMessage(error instanceof Error ? error.message : "The event could not be saved.");
      } finally {
        window.dispatchEvent(new Event("ci-operations-refresh"));
      }
    });
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-medium text-ink-muted">Precision
          <select className={field} value={precision} onChange={(change) => setPrecision(change.target.value as "day" | "month")}>
            <option value="day">Exact day</option>
            <option value="month">Month only</option>
          </select>
        </label>
        <label className="text-xs font-medium text-ink-muted">{precision === "month" ? "Month" : "Date"}
          <input required className={field} type={precision === "month" ? "month" : "date"} value={date} onChange={(change) => setDate(change.target.value)} />
        </label>
        <label className="text-xs font-medium text-ink-muted">Type
          <select className={field} value={type} onChange={(change) => setType(change.target.value as CiEventType)}>
            {CI_EVENT_TYPES.map((item) => <option key={item} value={item}>{CI_EVENT_TYPE_LABELS[item]}</option>)}
          </select>
        </label>
      </div>
      {type === "event_appearance" ? (
        <label className="block text-xs font-medium text-ink-muted">Role at the event
          <select className={field} value={role} onChange={(change) => setRole(change.target.value)}>
            <option value="">Not stated</option>
            {CI_APPEARANCE_ROLES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block text-xs font-medium text-ink-muted">Description ({140 - description.length} characters left)
        <input required maxLength={140} className={field} value={description} onChange={(change) => setDescription(change.target.value)} placeholder="What happened, in one line" />
      </label>
      <label className="block text-xs font-medium text-ink-muted">Context (optional)
        <textarea rows={2} className={`${field} h-auto py-1.5`} value={context} onChange={(change) => setContext(change.target.value)} />
      </label>
      <label className="block text-xs font-medium text-ink-muted">Where this comes from (required)
        <input required className={field} value={note} onChange={(change) => setNote(change.target.value)} placeholder="For example: launch webinar, analyst call, their newsroom" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-ink-muted">Source URL (optional, public)
          <input type="url" className={field} value={sourceUrl} onChange={(change) => setSourceUrl(change.target.value)} placeholder="https://" />
        </label>
        <label className="text-xs font-medium text-ink-muted">Quote from that page (optional)
          <input className={field} value={quote} onChange={(change) => setQuote(change.target.value)} disabled={!sourceUrl} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button primary" disabled={pending || !date || !description.trim() || !note.trim()}>{pending ? "Saving…" : "Add event"}</button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}
