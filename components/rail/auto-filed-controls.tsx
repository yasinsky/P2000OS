"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AUTO_FILED_LABEL } from "../../lib/competitive-intelligence/auto-filing";
import { Pill } from "./primitives";

// Marks something AI filed on its own, with the two corrections a person can make.
export function AutoFiledControls({ entity, id, showPill = true }: { entity: "signal" | "event"; id: string; showPill?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function decide(decision: "confirm" | "reject") {
    setPending(true); setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/auto-filed", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entity, id, decision }) });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "That could not be saved.");
      setDone(decision === "confirm" ? "Confirmed: this stays on the Timeline." : `Rejected: not on the ${entity === "event" ? "Timeline" : "signals list"}. The decision is kept in history.`);
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setPending(false); }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {showPill ? <Pill tone="warning">{AUTO_FILED_LABEL}</Pill> : null}
      <button type="button" disabled={pending} onClick={() => void decide("confirm")} className="text-brand-ink underline disabled:opacity-50">Confirm filing</button>
      <button type="button" disabled={pending} onClick={() => void decide("reject")} className="text-brand-ink underline disabled:opacity-50">Reject</button>
      {done ? <span role="status" className="text-ink">{done}</span> : null}
      {error ? <span role="alert" className="text-danger">{error}</span> : null}
    </span>
  );
}
