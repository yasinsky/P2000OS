"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiActionButton } from "../competitive-intelligence-actions";
import { Pill } from "./primitives";
import type { RegulationCandidate } from "../../lib/competitive-intelligence/regulation-candidates";

// Regulations companies bring up. Tracking one puts it in scope; ignoring it hides it for good.
export function RegulationCandidates({ candidates, tracked, formats }: { candidates: RegulationCandidate[]; tracked: string[]; formats: Array<{ name: string; with: string[] }> }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(name: string, decision: "tracked" | "ignored", kind: RegulationCandidate["kind"]) {
    setPending(true); setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/regulations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, decision, kind }) });
      if (!response.ok) throw new Error("That could not be saved.");
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setPending(false); }
  }

  return (
    <div className="space-y-2 text-sm">
      {tracked.length ? <p className="text-ink-muted">In scope: {tracked.join(", ")}</p> : null}
      {formats.length ? <p className="text-ink-muted">Formats in scope: {formats.map((format) => (format.with.length ? `${format.name} (seen with ${format.with.join(", ")})` : format.name)).join(", ")}</p> : null}
      <ApiActionButton
        endpoint="/api/v1/competitive-intelligence/regulations/propose"
        pendingLabel="Reading statements…"
        success="Finished reading statements. New names await your decision below."
        className="button secondary"
      >
        Find regulations in statements
      </ApiActionButton>
      {candidates.length ? (
        <ul className="divide-y divide-line">
          {candidates.map((candidate) => (
            <li key={candidate.slug} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-medium text-ink">{candidate.name}</span> {candidate.kind === "format" ? <Pill tone="info">Format</Pill> : null} <span className="text-xs text-ink-muted">· {candidate.mentions} mention{candidate.mentions === 1 ? "" : "s"} · {candidate.companies.join(", ")}</span>{candidate.proposal ? <> <Pill>AI · {candidate.proposal.confidence}%</Pill><span className="mt-1 block text-xs text-ink-muted">&ldquo;{candidate.proposal.excerpt}&rdquo;</span></> : null}</span>
              <span className="flex gap-3 text-xs">
                <button type="button" disabled={pending} onClick={() => void decide(candidate.name, "tracked", candidate.kind)} className="text-brand-ink underline disabled:opacity-50">Track</button>
                <button type="button" disabled={pending} onClick={() => void decide(candidate.name, "ignored", candidate.kind)} className="text-brand-ink underline disabled:opacity-50">Ignore</button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-muted">No new regulations mentioned in Signals yet.</p>}
      {error ? <p role="alert" className="text-danger">{error}</p> : null}
    </div>
  );
}
