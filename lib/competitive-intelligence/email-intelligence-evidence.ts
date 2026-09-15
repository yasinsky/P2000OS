import type { EmailIntakeAnalysisOutput } from "../email-intake/types";

// Projects a rich Email Intake analysis into a readable, plain-text CI
// evidence body. Kept dependency-free (no repository/Cloudflare imports) so
// it can be exercised directly in unit tests, unlike the CI service itself.
export function renderEmailIntelligenceEvidenceContent(
  analysis: EmailIntakeAnalysisOutput,
): string {
  const lines: string[] = [];
  const brief = analysis.executiveBrief;
  lines.push("Executive brief");
  lines.push(`What happened: ${brief.whatHappened}`);
  lines.push(`Why it matters: ${brief.whyItMatters}`);
  lines.push(`What's genuinely new: ${brief.genuinelyNew}`);
  lines.push(`Strategy signal: ${brief.strategySignal}`);
  if (brief.whatToTrack.length) {
    lines.push(`What to track: ${brief.whatToTrack.join("; ")}`);
  }
  if (analysis.evidenceObjects.length) {
    lines.push("");
    lines.push("Evidence");
    for (const evidence of analysis.evidenceObjects) {
      lines.push(
        `- [${evidence.evidenceType}] ${evidence.description} — "${evidence.supportingQuote}"`,
      );
    }
  }
  if (analysis.narrative.changeType !== "first_observation") {
    lines.push("");
    lines.push("What changed since prior emails");
    lines.push(analysis.narrative.whatChanged);
  }
  return lines.join("\n");
}

// Structured metadata attached to the CI evidence row, following the same
// pattern as other structured arrays (e.g. `citations`) already stored in
// `ci_evidence.metadata_json`.
export function buildEmailIntelligenceEvidenceMetadata(analysis: EmailIntakeAnalysisOutput) {
  return {
    acquisition: "email_intelligence_extraction" as const,
    evidenceObjects: analysis.evidenceObjects,
    knowledgeGraph: analysis.knowledgeGraph,
    narrative: analysis.narrative,
  };
}
