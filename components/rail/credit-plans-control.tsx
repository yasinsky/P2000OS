"use client";

import { useEffect, useState, type FormEvent } from "react";
import { CREDIT_LABELS, CREDIT_PROVIDERS, creditRateMicros, type CreditPlan, type CreditPlans, type CreditProvider } from "../../lib/provider-credits";

const ENDPOINT = "/api/v1/settings/credit-plans";

function PlanRow({ provider, plan, onSaved }: { provider: CreditProvider; plan: CreditPlan | undefined; onSaved: (plans: CreditPlans) => void }) {
  const [credits, setCredits] = useState(plan ? String(plan.monthlyCredits) : "");
  const [price, setPrice] = useState(plan ? String(plan.monthlyPriceUsd) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true); setError(null);
    try {
      const body = { provider, plan: credits.trim() ? { monthlyCredits: Number(credits), monthlyPriceUsd: Number(price || 0) } : null };
      const response = await fetch(ENDPOINT, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The plan could not be saved.");
      onSaved(data.plans);
    } catch (e) { setError(e instanceof Error ? e.message : "The plan could not be saved."); } finally { setPending(false); }
  }

  return (
    <form onSubmit={save} className="space-y-1">
      <div className="flex flex-wrap items-end gap-3">
        <p className="w-28 py-2 font-medium text-ink">{CREDIT_LABELS[provider]}</p>
        <label className="grid gap-1">Credits a month
          <input type="number" min="1" step="1" value={credits} onChange={(event) => setCredits(event.target.value)} className="w-32 rounded border border-line bg-surface p-2" />
        </label>
        <label className="grid gap-1">Price a month (USD)
          <input type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} className="w-32 rounded border border-line bg-surface p-2" />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-line px-3 py-2 text-ink disabled:opacity-50">{pending ? "Saving…" : "Save"}</button>
      </div>
      {plan ? <p className="text-ink-muted">Each credit counts as ${(creditRateMicros(plan) / 1_000_000).toFixed(6)}.</p> : null}
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
    </form>
  );
}

// Plan prices value credits, so search and capture count in spend and towards the cap.
export function CreditPlansControl() {
  const [plans, setPlans] = useState<CreditPlans | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(ENDPOINT).then((response) => response.json()).then((data) => setPlans(data.plans)).catch(() => setError("Credit plans could not be loaded. Saved plans still apply."));
  }, []);

  return (
    <div className="space-y-4 text-sm">
      <p className="text-ink-muted">Enter what you pay. Use a price of 0 for a free plan. New usage is valued from here on; usage already recorded keeps its cost. Clear the credits to remove a plan.</p>
      {plans ? CREDIT_PROVIDERS.map((provider) => <PlanRow key={provider} provider={provider} plan={plans[provider]} onSaved={setPlans} />) : null}
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
    </div>
  );
}
