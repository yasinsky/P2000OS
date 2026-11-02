"use client";

import { useState } from "react";
import { ECONOMY_PROVIDER_LABELS } from "../../lib/ai-routing/economy-order";

// The order economy tasks try providers in. Moves save straight away.
export function EconomyOrderControl({ initialOrder, geminiReady }: { initialOrder: string[]; geminiReady: boolean }) {
  const [order, setOrder] = useState(initialOrder);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function move(index: number, by: number) {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setPending(true); setError(null);
    try {
      const response = await fetch("/api/v1/settings/economy-order", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ order: next }) });
      if (!response.ok) throw new Error();
      setOrder(next);
    } catch { setError("The order could not be saved."); } finally { setPending(false); }
  }

  return (
    <div className="space-y-3 text-sm">
      <ol className="divide-y divide-line">
        {order.map((provider, index) => (
          <li key={provider} className="flex items-center justify-between gap-3 py-2">
            <span className="text-ink">{index + 1}. {ECONOMY_PROVIDER_LABELS[provider] ?? provider}{provider === "google" && !geminiReady ? <span className="text-ink-muted"> · no API key yet, so skipped</span> : null}</span>
            <span className="flex gap-2">
              <button type="button" aria-label={`Move ${ECONOMY_PROVIDER_LABELS[provider] ?? provider} up`} disabled={pending || index === 0} onClick={() => move(index, -1)} className="rounded border border-line px-2 py-1 disabled:opacity-40">Up</button>
              <button type="button" aria-label={`Move ${ECONOMY_PROVIDER_LABELS[provider] ?? provider} down`} disabled={pending || index === order.length - 1} onClick={() => move(index, 1)} className="rounded border border-line px-2 py-1 disabled:opacity-40">Down</button>
            </span>
          </li>
        ))}
      </ol>
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
      <p className="text-ink-muted">Used for economy tasks on public evidence, which today means suggesting feature relevance. Google may use free-tier inputs to improve its products, so the free tier never receives anything drawn from your emails or uploads, wherever it sits here. If it refuses a call, the next provider takes over.</p>
    </div>
  );
}
