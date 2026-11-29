"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiActionButton } from "../competitive-intelligence-actions";
import { Pill } from "./primitives";
import { Tabs } from "./interactive";
import type { DecidedRegulation, RegulationCandidate } from "../../lib/competitive-intelligence/regulation-candidates";

// Regulations companies bring up. Tracking one puts it in scope; ignoring it hides it for good.
export function RegulationCandidates({ candidates, decided = [], tracked, formats, certifications, researchAvailable }: { candidates: RegulationCandidate[]; decided?: DecidedRegulation[]; tracked: string[]; formats: Array<{ name: string; with: string[] }>; certifications: string[]; researchAvailable: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"review" | "tracked" | "ignored">("review");
  const trackedRows = decided.filter((item) => item.state === "tracked");
  const ignoredRows = decided.filter((item) => item.state === "ignored");

  async function decide(name: string, decision: "tracked" | "ignored" | "undecided", kind: RegulationCandidate["kind"]) {
    setPending(true); setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/regulations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, decision, kind }) });
      if (!response.ok) throw new Error("That could not be saved.");
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be saved."); } finally { setPending(false); }
  }

  async function research(name: string, kind: RegulationCandidate["kind"]) {
    setPending(true); setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/regulations/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, kind }) });
      const body = await response.json().catch(() => null) as { status?: string; error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? "That could not be researched.");
      if (body?.status === "no_result") throw new Error(`The web search found nothing citable for ${name}.`);
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "That could not be researched."); } finally { setPending(false); }
  }

  return (
    <div className="space-y-2 text-sm">
      {tracked.length ? <p className="text-ink-muted">In scope: {tracked.join(", ")}</p> : null}
      {certifications.length ? <p className="text-ink-muted">Certifications in scope: {certifications.join(", ")}</p> : null}
      {formats.length ? <p className="text-ink-muted">Formats in scope: {formats.map((format) => (format.with.length ? `${format.name} (seen with ${format.with.join(", ")})` : format.name)).join(", ")}</p> : null}
      <ApiActionButton
        endpoint="/api/v1/competitive-intelligence/regulations/propose"
        pendingLabel="Reading statements…"
        success="Finished reading statements. New names await your decision below."
        className="button secondary"
      >
        Find regulations in statements
      </ApiActionButton>
      {researchAvailable ? (
        <ApiActionButton
          endpoint="/api/v1/competitive-intelligence/regulations/research/all"
          pendingLabel="Researching names…"
          success="Finished researching. The explanations are on each name below."
          className="button secondary"
        >
          Research new names
        </ApiActionButton>
      ) : <p className="text-xs text-ink-muted">Web research is not set up for this workspace, so names cannot be researched yet.</p>}
      <Tabs label="Regulation names" value={view} onChange={setView} tabs={[
        { id: "review", label: `To review (${candidates.length})` },
        { id: "tracked", label: `Tracked (${trackedRows.length})` },
        { id: "ignored", label: `Ignored (${ignoredRows.length})` },
      ]} />
      {view !== "review" ? (
        (view === "tracked" ? trackedRows : ignoredRows).length ? (
          <ul className="divide-y divide-line">
            {(view === "tracked" ? trackedRows : ignoredRows).map((item) => (
              <li key={item.slug} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-ink">{item.name}</span> {item.kind === "format" ? <Pill tone="info">Format</Pill> : item.kind === "certification" ? <Pill tone="success">Certification</Pill> : null}{" "}
                  <span className="text-xs text-ink-muted">· {item.mentions ? `${item.mentions} mention${item.mentions === 1 ? "" : "s"} · ${item.companies.join(", ")}` : "not mentioned in current statements"}</span>
                  {item.research ? <ResearchNote research={item.research} /> : <span className="mt-1 block text-xs text-ink-muted">Not researched yet. Mentioned in a statement is not the same as applying to anyone.</span>}
                </span>
                <span className="flex gap-3 text-xs">
                  {researchAvailable ? <button type="button" disabled={pending} onClick={() => void research(item.name, item.kind)} className="text-brand-ink underline disabled:opacity-50">{item.research ? "Research again" : "Research"}</button> : null}
                  <button type="button" disabled={pending} onClick={() => void decide(item.name, view === "tracked" ? "ignored" : "tracked", item.kind)} className="text-brand-ink underline disabled:opacity-50">{view === "tracked" ? "Ignore" : "Track"}</button>
                  <button type="button" disabled={pending} onClick={() => void decide(item.name, "undecided", item.kind)} className="text-brand-ink underline disabled:opacity-50">Return to review</button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink-muted">{view === "tracked" ? "No names tracked yet." : "No names ignored."}</p>
      ) : null}
      {view !== "review" ? null : candidates.length ? (
        <ul className="divide-y divide-line">
          {candidates.map((candidate) => (
            <li key={candidate.slug} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><span className="font-medium text-ink">{candidate.name}</span> {candidate.kind === "format" ? <Pill tone="info">Format</Pill> : candidate.kind === "certification" ? <Pill tone="success">Certification</Pill> : null} <span className="text-xs text-ink-muted">· {candidate.mentions} mention{candidate.mentions === 1 ? "" : "s"} · {candidate.companies.join(", ")}</span>{candidate.proposal ? <> <Pill>AI · {candidate.proposal.confidence}%</Pill><span className="mt-1 block text-xs text-ink-muted">&ldquo;{candidate.proposal.excerpt}&rdquo;</span></> : null}{candidate.research ? <ResearchNote research={candidate.research} /> : null}</span>
              <span className="flex gap-3 text-xs">
                {researchAvailable ? <button type="button" disabled={pending} onClick={() => void research(candidate.name, candidate.kind)} className="text-brand-ink underline disabled:opacity-50">{candidate.research ? "Research again" : "Research"}</button> : null}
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

function ResearchNote({ research }: { research: NonNullable<RegulationCandidate["research"]> }) {
  return (
    <span className="mt-1 block text-xs text-ink-muted">
      <Pill>Researched</Pill> {research.summary}
      {research.involves.length ? <> <span className="font-medium">Involves:</span> {research.involves.join(", ")}.</> : null}{" "}
      {research.sources.map((source, index) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer" className="text-brand-ink underline">[{index + 1}] {source.title}{" "}</a>)}
    </span>
  );
}
