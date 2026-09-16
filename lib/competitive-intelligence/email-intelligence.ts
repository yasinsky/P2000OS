// Structural view of an email-intake analysis output. Kept local so competitive
// intelligence never imports the email-intake module.
export interface EmailIntelligenceAnalysis {
  executiveBrief: {
    whatHappened: string;
    whyItMatters: string;
    genuinelyNew: string;
    whatToTrack: string[];
    strategySignal: string;
    confidence: number;
    uncertainty: string | null;
  };
  businessInterpretation: Record<string, unknown>;
  evidenceObjects: Array<{
    evidenceType: string;
    normalizedTitle: string;
    description: string;
    supportingQuote: string;
    confidence: number;
    claimNature: string;
  }>;
  narrative: Record<string, unknown>;
  knowledgeGraph: { nodes: unknown[]; edges: unknown[] };
}

export function renderEmailIntelligenceContent(input: {
  subject: string;
  analysis: EmailIntelligenceAnalysis;
}) {
  const { executiveBrief, evidenceObjects } = input.analysis;
  const lines = [
    `# ${input.subject}`,
    "",
    "## What happened",
    executiveBrief.whatHappened,
    "",
    "## Why it matters",
    executiveBrief.whyItMatters,
    "",
    "## What is genuinely new",
    executiveBrief.genuinelyNew,
    "",
    "## Strategy signal",
    executiveBrief.strategySignal,
  ];
  if (executiveBrief.whatToTrack.length) {
    lines.push("", "## What to track", ...executiveBrief.whatToTrack.map((item) => `- ${item}`));
  }
  if (executiveBrief.uncertainty) {
    lines.push("", "## Stated uncertainty", executiveBrief.uncertainty);
  }
  if (evidenceObjects.length) {
    lines.push("", "## Extracted evidence");
    for (const item of evidenceObjects) {
      lines.push(
        "",
        `### ${item.normalizedTitle}`,
        `${item.evidenceType} · ${item.claimNature} · confidence ${item.confidence}`,
        item.description,
        `> ${item.supportingQuote}`,
      );
    }
  }
  return lines.join("\n");
}

export function buildEmailIntelligenceMetadata(input: {
  emailId: string;
  analysisId: string | null;
  analysis: EmailIntelligenceAnalysis;
}) {
  return {
    acquisition: "email_intake_analysis",
    email_id: input.emailId,
    email_analysis_id: input.analysisId,
    executive_brief: input.analysis.executiveBrief,
    business_interpretation: input.analysis.businessInterpretation,
    evidence_objects: input.analysis.evidenceObjects,
    narrative: input.analysis.narrative,
    knowledge_graph: input.analysis.knowledgeGraph,
  };
}
