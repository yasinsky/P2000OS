"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocalFlag } from "./local-flag";
import type { ScopeCompany } from "../../lib/scope";
import { Button } from "./primitives";

const DISMISS_KEY = "pmm-self-prompt-dismissed";

// First-run question: which tracked company is yours? Self anchors the matrix
// and the "Competitors only" scope, so it is asked once instead of hidden per row.
export function SelfPrompt({ companies }: { companies: ScopeCompany[] }) {
  const router = useRouter();
  const [dismissed, setDismissed] = useLocalFlag(DISMISS_KEY);
  const [choice, setChoice] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (dismissed || !companies.length || companies.some((company) => company.self)) return null;

  async function save() {
    if (!choice) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(choice)}/self`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isSelf: true }),
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "Could not save.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setPending(false);
    }
  }

  function dismiss() {
    setDismissed(true);
  }

  return (
    <div role="region" aria-label="Choose your company" className="flex flex-wrap items-center gap-3 border-b border-line bg-brand-tint px-4 py-2 text-sm text-brand-ink md:px-6">
      <span className="font-medium">Which company is yours?</span>
      <select aria-label="Your company" value={choice} onChange={(event) => setChoice(event.target.value)} className="rounded-md border border-line-strong bg-surface px-2 py-1 text-ink">
        <option value="">Select company</option>
        {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select>
      <Button variant="filled" disabled={!choice || pending} onClick={() => void save()}>This is us</Button>
      <Button variant="text" onClick={dismiss}>Not now</Button>
      {error ? <span role="status" className="text-danger">{error}</span> : null}
    </div>
  );
}
