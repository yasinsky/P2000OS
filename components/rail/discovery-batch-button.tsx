"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

/** Starts the release-notes search for the next few companies that have neither release notes nor a decision. */
export function DiscoveryBatchButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function run() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/discovery/release-notes/batch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ origin: "on_demand" }) });
      const data = await response.json() as { results?: unknown[]; remaining?: number; error?: string };
      if (!response.ok) throw new Error(data.error ?? "The search could not be started.");
      const count = data.results?.length ?? 0;
      setMessage(count === 0 ? "Every company already has release notes or a decision." : `Searched ${count} ${count === 1 ? "company" : "companies"}.${data.remaining ? ` ${data.remaining} more to go: run it again.` : ""}`);
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The search could not be started."); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy} onClick={() => void run()}>{busy ? "Searching…" : "Find release notes for companies without them"}</Button>
      {message ? <p role="status" className="text-sm text-ink-muted">{message}</p> : null}
    </div>
  );
}
