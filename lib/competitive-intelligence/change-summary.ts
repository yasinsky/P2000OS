import type { ChangeRow, Coverage } from "./changes";

/**
 * UX-06: a short, cited "what changed" paragraph the PMM can paste into Slack. Facts come only
 * from accepted events that cite stored evidence; the "why it matters to us" line is the
 * author's own interpretation and is labelled as such. Nothing here calls AI or posts anywhere.
 */

export type SummaryInput = {
  companyName: string;
  periodLabel: string;
  /** The changes the author selected, newest first. */
  selected: ChangeRow[];
  /** Accepted changes in the period before selection (for the "showing N of M" caveat). */
  totalInPeriod: number;
  coverage: Pick<Coverage, "state" | "explanation">;
  /** The author's own interpretation; empty means not written yet. */
  why: string;
  /** Where PMM OS is served, so evidence links work when pasted. */
  origin: string;
};

export type SummaryDraft = { text: string; warnings: string[]; included: number; omittedUncited: number };

/** Wording for a quoted summary: what the coverage gap means for the changes listed, not for an empty period. */
const COVERAGE_NOTES: Record<string, string | null> = {
  ok: null,
  failing: "Every monitored source failed its last check, so recent changes may be missing.",
  stale: "No monitored source has been checked recently, so recent changes may be missing.",
  never_captured: "No monitored source has been captured yet, so this list may be incomplete.",
  no_sources: "No source is monitored for this organisation, so this list may be incomplete.",
};

function datePhrase(change: ChangeRow) {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${change.eventDate}T00:00:00Z`));
  if (change.datePrecision === "month") return `${format({ month: "short", year: "numeric" })} (month only)`;
  const day = format({ day: "numeric", month: "short", year: "numeric" });
  return change.futureDated ? `scheduled ${day}` : day;
}

export function buildSummary(input: SummaryInput): SummaryDraft {
  const cited = input.selected.filter((change) => change.inDossier);
  const omittedUncited = input.selected.length - cited.length;
  const warnings: string[] = [];
  const lines = [`${input.companyName}: what changed, ${input.periodLabel}`, ""];
  if (!cited.length) warnings.push("No selected change cites stored evidence, so there is nothing to state as fact.");
  for (const change of cited) {
    lines.push(`• ${datePhrase(change)}: ${change.description} (${change.typeLabel})${change.aiUnreviewed ? " [AI-filed, not yet reviewed by a person]" : ""}`);
    const sources = change.evidence.slice(0, 2).map((evidence) => {
      const internal = `${input.origin}/competitive-intelligence/evidence/${encodeURIComponent(evidence.evidenceId)}`;
      return `${evidence.title ?? "Captured evidence"} ${evidence.sourceUrl ? `${evidence.sourceUrl} · ` : ""}${internal}`;
    });
    lines.push(`  Source: ${sources.join(" | ")}`);
  }
  const why = input.why.trim();
  if (why) lines.push("", `Why it matters to us (author's interpretation, not evidence): ${why}`);
  else warnings.push("Write why this matters to us. The summary has no interpretation yet.");
  const caveats: string[] = [];
  if (input.selected.length < input.totalInPeriod) caveats.push(`Showing ${input.selected.length} of ${input.totalInPeriod} accepted changes in this period.`);
  if (omittedUncited) caveats.push(`${omittedUncited} selected ${omittedUncited === 1 ? "change has" : "changes have"} no stored evidence and ${omittedUncited === 1 ? "is" : "are"} left out.`);
  const coverageNote = COVERAGE_NOTES[input.coverage.state];
  if (coverageNote) caveats.push(coverageNote);
  if (caveats.length) lines.push("", ...caveats.map((caveat) => `Note: ${caveat}`));
  return { text: lines.join("\n"), warnings, included: cited.length, omittedUncited };
}
