import type { EmailIntakeAnalysisOutput, EmailIntakeRawLink } from "../email-intake/types";
import { redactLinksForAnalysis } from "../email-intake/link-redaction";

// CI receives derived intelligence only. Keep URL originals in Email Intake's
// raw evidence, including links in older analyses and links missed by extraction.
export function redactEmailIntelligenceText(text: string, links: EmailIntakeRawLink[] = []): string {
  return redactLinksForAnalysis(text, links).text.replace(/https?:\/\/[^\s<>"'\]\)]+/gi, (url) => {
    try { return `[link: ${new URL(url).hostname}]`; } catch { return "[link]"; }
  });
}

function redactProjection<T>(value: T, links: EmailIntakeRawLink[]): T {
  if (typeof value === "string") return redactEmailIntelligenceText(value, links) as T;
  if (Array.isArray(value)) return value.map((item) => redactProjection(item, links)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactProjection(item, links)])) as T;
  }
  return value;
}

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
        evidence.normalizedTitle,
        `- [${evidence.evidenceType}] ${evidence.description} — "${evidence.supportingQuote}"`,
        `Claim: ${evidence.claimNature}; confidence: ${evidence.confidence}`,
      );
    }
  }
  if (analysis.narrative.changeType !== "first_observation") {
    lines.push("");
    lines.push("What changed since prior emails");
    lines.push(analysis.narrative.whatChanged);
  }
  if (brief.uncertainty) lines.push("", `Stated uncertainty: ${brief.uncertainty}`);
  return redactEmailIntelligenceText(lines.join("\n"), analysis.rawExtraction.links);
}

// Structured metadata attached to the CI evidence row, following the same
// pattern as other structured arrays (e.g. `citations`) already stored in
// `ci_evidence.metadata_json`.
export function buildEmailIntelligenceEvidenceMetadata(
  analysis: EmailIntakeAnalysisOutput,
  provenance?: { emailId: string; analysisId: string | null },
) {
  return redactProjection({
    acquisition: "email_intelligence_extraction" as const,
    ...provenance,
    executiveBrief: analysis.executiveBrief,
    businessInterpretation: analysis.businessInterpretation,
    evidenceObjects: analysis.evidenceObjects,
    knowledgeGraph: analysis.knowledgeGraph,
    narrative: analysis.narrative,
  }, analysis.rawExtraction.links);
}
