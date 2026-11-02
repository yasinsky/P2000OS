"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./primitives";
import { WorkingContextLink as Link } from "./working-context-link";

export function SourceCandidateActions({ id, companyId, collectable, ignored }: { id: string; companyId: string; collectable: boolean; ignored: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function decide(decision: "monitor" | "ignore") {
    setPending(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/source-candidates/${encodeURIComponent(id)}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "The source decision could not be saved.");
      setMessage(decision === "ignore" ? "Ignored. No capture started." : "Configured. Capture is manual unless regulator background scans are enabled.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The source decision could not be saved."); }
    finally { setPending(false); }
  }
  return <div className="mt-2 space-y-2">
    <p className="text-xs">Configure this URL without capturing it or calling AI. For regulators, existing background-scan settings still apply.</p>
    <div className="flex flex-wrap gap-1">
      {collectable ? <Button variant="outlined" disabled={pending} onClick={() => void decide("monitor")}>Configure source</Button> : <Link prefetch={false} href={`/competitive-intelligence/companies/${encodeURIComponent(companyId)}?tab=sources#add-source`} className="text-brand-ink underline">Add material manually</Link>}
      {!ignored ? <Button variant="text" disabled={pending} onClick={() => void decide("ignore")}>Ignore candidate</Button> : null}
    </div>
    {message ? <p role="status">{message}</p> : null}
  </div>;
}
