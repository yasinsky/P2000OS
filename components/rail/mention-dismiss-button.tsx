"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

/** Sets one mention aside as "not about this company", or puts it back. The page and its evidence are not changed. */
export function MentionDismissButton({ companyId, evidenceId, dismissed }: { companyId: string; evidenceId: string; dismissed: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/mentions`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ evidenceId, action: dismissed ? "restore" : "dismiss" }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "That could not be saved.");
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "That could not be saved."); }
    finally { setBusy(false); }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant="text" disabled={busy} onClick={() => void send()}>{busy ? "Saving…" : dismissed ? "Put back" : "Not about this company"}</Button>
      {error ? <span role="alert" className="text-danger">{error}</span> : null}
    </span>
  );
}
