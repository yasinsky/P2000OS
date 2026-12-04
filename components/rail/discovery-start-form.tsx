"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";
import { ensureOk, failureMessage, needsRefresh, requestJson } from "../../lib/action-recovery";

const BASE = "/api/v1/competitive-intelligence/discovery";

/** On demand: look for one company's downloadable content, or its release notes. Costs requests, so it is never automatic. */
export function DiscoveryStartForm({ companies, selected }: { companies: Array<{ id: string; name: string; hasWebsite: boolean }>; selected: string | null }) {
  const router = useRouter();
  const [companyId, setCompanyId] = useState(selected ?? companies[0]?.id ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const company = companies.find((item) => item.id === companyId);

  async function run(path: string, label: string) {
    setBusy(label); setMessage(null);
    try {
      const result = await requestJson<{ candidates?: unknown[]; reused?: boolean }>(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId, origin: "on_demand" }) });
      const data = ensureOk(result, "The search could not be completed.");
      const count = data.candidates?.length ?? 0;
      setMessage(data.reused ? "Already waiting for your decision below." : count ? `Found ${count}. Confirm below.` : "Nothing found. You can decide below.");
      router.refresh();
    } catch (error) {
      setMessage(failureMessage(error, "The search could not be completed."));
      // A lost answer or a conflict: the search may have saved a workstream, so show what the page holds.
      if (needsRefresh(error)) router.refresh();
    }
    finally { setBusy(null); }
  }

  if (!companies.length) return null;
  return (
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label className="grid gap-1">Company
        <select className="rounded border border-line bg-surface p-2 text-ink" value={companyId} onChange={(event) => setCompanyId(event.target.value)}>
          {companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <Button variant="outlined" disabled={busy !== null || !company?.hasWebsite} onClick={() => void run("/release-notes", "notes")}>{busy === "notes" ? "Searching…" : "Find release notes"}</Button>
      <Button variant="outlined" disabled={busy !== null || !company?.hasWebsite} onClick={() => void run("/customer-cases", "cases")}>{busy === "cases" ? "Looking…" : "Find customer stories"}</Button>
      <Button variant="outlined" disabled={busy !== null || !company?.hasWebsite} onClick={() => void run("/gated-downloads", "downloads")}>{busy === "downloads" ? "Looking…" : "Find downloadable content"}</Button>
      {company && !company.hasWebsite ? <p className="text-ink-muted">Add this company&apos;s website first.</p> : null}
      {message ? <p role="status" className="text-ink-muted">{message}</p> : null}
    </div>
  );
}
