"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { MonthlyCapState } from "../../lib/monthly-cap";

const ENDPOINT = "/api/v1/settings/monthly-cap";

// The workspace's hard monthly limit. Automatic work does not run until one is set.
export function MonthlyCapControl() {
  const [state, setState] = useState<MonthlyCapState | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function accept(next: MonthlyCapState) {
    setState(next);
    setAmount(next.capUsd == null ? "" : String(next.capUsd));
  }

  useEffect(() => {
    fetch(ENDPOINT).then((response) => response.json()).then(accept).catch(() => setError("The monthly cap could not be loaded. Any existing cap still applies."));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true); setError(null);
    try {
      const response = await fetch(ENDPOINT, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ capUsd: amount.trim() ? Number(amount) : null }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The cap could not be saved.");
      accept(data);
    } catch (e) { setError(e instanceof Error ? e.message : "The cap could not be saved."); } finally { setPending(false); }
  }

  return (
    <form onSubmit={save} className="space-y-2 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1">Monthly spend cap (USD)
          <input type="number" min="0.01" max="1000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className="w-32 rounded border border-line bg-surface p-2" />
        </label>
        <button type="submit" disabled={pending || !state} className="rounded border border-line px-3 py-2 text-ink disabled:opacity-50">{pending ? "Saving…" : "Save cap"}</button>
      </div>
      {state ? <p className={state.exceeded ? "text-danger" : "text-ink-muted"}>${state.spentUsd.toFixed(2)} used this month (UTC){state.capUsd == null ? ". No cap is set, so automatic work stays off." : ` of $${state.capUsd.toFixed(2)}.`}{state.exceeded ? " AI and search are stopped until you raise the cap or the month ends." : ""}</p> : null}
      <p className="text-ink-muted">Covers routed AI tasks and company search. Only recorded usage counts, so Firecrawl and Browserless credits are not included yet. Clear the field to remove the cap.</p>
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
    </form>
  );
}
