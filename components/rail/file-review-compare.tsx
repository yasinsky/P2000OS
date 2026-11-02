"use client";

import { useEffect, useState } from "react";
import { FINDING_LABEL, RESOLUTIONS, RESOLUTION_LABEL, type Finding, type FindingKind, type ImpactItem, type Resolution } from "../../lib/dataset-files-compare";
import { Button, Pill, type PillTone } from "./primitives";

export type ReviewDecisions = { resolutions: Record<string, Resolution>; kinds: Record<string, FindingKind> };
export type CompareStatus = { pending: boolean; unresolved: number; decisions: ReviewDecisions };

const tone: Record<FindingKind, PillTone> = { matches: "neutral", contradicts: "danger", overlaps: "warning", corroborates: "success" };
const existingLabel = { statement: "Statement", signal: "Signal", knowledge: "Company knowledge", event: "Event" } as const;

async function failure(response: Response, fallback: string) {
  try { return ((await response.json()) as { error?: string }).error ?? fallback; } catch { return fallback; }
}

/**
 * Review-step comparison: the incoming text against what is already known about the company.
 * Deterministic and read-only on its own; the AI re-read is a separate, explicitly consented request.
 */
export function ReviewCompare({ companyId, companyName, markdown, onStatus }: {
  companyId: string | null; companyName: string | null; markdown: string; onStatus: (status: CompareStatus) => void;
}) {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [impact, setImpact] = useState<ImpactItem[]>([]);
  const [loading, setLoading] = useState(Boolean(companyId));
  const [error, setError] = useState<string | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
  const [aiOpen, setAiOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [compared, setCompared] = useState<string | null>(null);
  const [initial] = useState(markdown);

  async function run(ai: boolean, text: string, started = false) {
    if (!companyId) return;
    if (!started) { if (ai) setAiBusy(true); else setLoading(true); }
    setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/files/compare", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, markdown: text, ...(ai ? { ai: true, aiConsent: true } : {}) }),
      });
      if (!response.ok) throw new Error(await failure(response, "The comparison could not be run."));
      const result = await response.json() as { findings: Finding[]; impact: ImpactItem[] };
      setFindings(result.findings);
      setImpact(result.impact);
      setCompared(text);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The comparison could not be run.");
    } finally {
      setLoading(false);
      setAiBusy(false);
    }
  }

  // Deterministic comparison runs when the company is set or changed; text edits ask for a re-run.
  // The parent remounts this panel (key) when the company changes, so state starts clean.
  useEffect(() => {
    if (companyId) void Promise.resolve().then(() => run(false, initial, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unresolved = findings.filter((finding) => finding.kind === "contradicts" && !resolutions[finding.id]).length;
  const kinds = Object.fromEntries(findings.filter((finding) => finding.by === "ai").map((finding) => [finding.id, finding.kind]));
  useEffect(() => {
    onStatus({ pending: loading || aiBusy, unresolved, decisions: { resolutions, kinds } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, aiBusy, unresolved, resolutions, findings]);

  if (!companyId) return <p className="mt-6 text-sm text-ink-muted">Choose a company to compare this file with what is already known about it.</p>;
  const stale = compared !== null && compared !== markdown;
  const counts = (kind: FindingKind) => findings.filter((finding) => finding.kind === kind).length;

  return (
    <section aria-label="Comparison with existing knowledge" className="mt-6 space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Compared with what is known about {companyName ?? "this company"}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {stale ? <span className="text-xs text-warning">Text edited since the last comparison.</span> : null}
          <Button variant="outlined" disabled={loading || aiBusy} onClick={() => void run(false, markdown)}>{loading ? "Comparing…" : "Re-run comparison"}</Button>
          <Button variant="text" onClick={() => setAiOpen(!aiOpen)}>AI comparison (optional)</Button>
        </div>
      </div>
      <p className="text-xs text-ink-muted">Matched on wording, figures and dates against Statements, Signals, company knowledge and Events. No AI runs unless you ask below.</p>
      {aiOpen ? (
        <div className="space-y-2 rounded-lg bg-subtle p-3 text-sm">
          <p className="text-xs text-ink-muted">Re-reads at most 12 of the pairs below and reclassifies them. Sends the incoming and existing excerpts (300 characters each) to the configured AI provider as confidential input through the AI Reasoning Router. Economy routing; maximum task cost $0.02; it stops if the monthly spend cap is reached. It cannot add or change anything: you still resolve each finding.</p>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> <span>I agree to send these excerpts to the AI provider.</span></label>
          <Button disabled={!consent || aiBusy || loading || !findings.length} onClick={() => void run(true, markdown)}>{aiBusy ? "Comparing with AI…" : "Run AI comparison"}</Button>
          {!findings.length ? <p className="text-xs text-ink-muted">No pairs to re-read.</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-danger">{error} You can still add the file; the comparison is not recorded.</p> : null}
      {loading && !findings.length ? <p role="status" className="text-sm text-ink-muted">Comparing…</p> : null}
      {compared !== null && !error && !findings.length ? <p role="status" className="text-sm text-ink-muted">Nothing in the existing knowledge matches, contradicts, overlaps or corroborates this text.</p> : null}
      {findings.length ? (
        <>
          <p role="status" className="text-sm">
            {counts("contradicts")} contradict · {counts("overlaps")} overlap · {counts("corroborates")} corroborate · {counts("matches")} match
            {unresolved ? <span className="text-danger"> · choose how to resolve {unresolved} contradiction{unresolved === 1 ? "" : "s"}</span> : null}
          </p>
          <ul className="space-y-3">
            {findings.map((finding) => (
              <li key={finding.id} className="rounded-lg border border-line p-3 text-sm">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Pill tone={tone[finding.kind]}>{FINDING_LABEL[finding.kind]}</Pill>
                  <span className="text-xs text-ink-muted">{finding.rationale}{finding.by === "ai" ? " (AI)" : ""}</span>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <blockquote className="rounded bg-brand-tint/50 p-2"><p className="mb-1 text-xs font-medium text-ink-muted">Incoming</p><p className="[overflow-wrap:anywhere]">{finding.incoming.text}</p></blockquote>
                  <blockquote className="rounded bg-subtle p-2">
                    <p className="mb-1 text-xs font-medium text-ink-muted">
                      Existing · {existingLabel[finding.existing.kind]} · {finding.existing.sourceUrl ? <a href={finding.existing.sourceUrl} target="_blank" rel="noreferrer" className="text-brand-ink underline">{finding.existing.sourceTitle}</a> : finding.existing.sourceTitle}{finding.existing.date ? ` · ${finding.existing.date}` : ""}
                    </p>
                    <p className="[overflow-wrap:anywhere]">{finding.existing.text}</p>
                  </blockquote>
                </div>
                <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  Resolution
                  <select
                    aria-label={`Resolution for “${finding.incoming.text.slice(0, 40)}”`}
                    value={resolutions[finding.id] ?? ""}
                    onChange={(event) => setResolutions((current) => ({ ...current, [finding.id]: event.target.value as Resolution }))}
                    className="rounded border border-line-strong bg-surface px-1.5 py-0.5 text-ink"
                  >
                    <option value="">{finding.kind === "contradicts" ? "Choose…" : "Keep both (default)"}</option>
                    {RESOLUTIONS.map((resolution) => <option key={resolution} value={resolution}>{RESOLUTION_LABEL[resolution]}</option>)}
                  </select>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-muted">Nothing existing is edited or deleted. “Incoming supersedes” links the new version to the one it replaces when that item rests on a single document, and archives a superseded Statement (restorable). Superseded or discarded incoming statements are archived. Every decision is recorded on the new evidence.</p>
        </>
      ) : null}
      {impact.length ? (
        <div className="rounded-lg bg-subtle p-3 text-sm">
          <p className="font-medium">Briefs and dossiers that may be affected</p>
          <ul className="mt-1 space-y-1">
            {impact.map((item) => (
              <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-baseline gap-2">
                <a href={item.href} className="text-brand-ink underline [overflow-wrap:anywhere]">{item.title}</a>
                <span className="text-xs text-ink-muted">{item.kind === "brief" ? "Brief" : "Dossier"} v{item.version} · {item.date.slice(0, 10)} · {item.cites ? "cites evidence behind a finding above" : "same company"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-muted">Existing versions stay as they are; nothing is recomposed. Regenerate them after adding if the new material matters.</p>
        </div>
      ) : null}
    </section>
  );
}
