import { sha256 } from "./parser";
import type { EmailIntakeAnalysisOutput, EmailIntakeSemanticSegment } from "./types";

type SegmentDraft = Pick<EmailIntakeSemanticSegment, "section" | "content">;

function evidence(output: EmailIntakeAnalysisOutput, types: string[]) {
  return output.evidenceObjects
    .filter((item) => types.includes(item.evidenceType))
    .map((item) => `${item.normalizedTitle}: ${item.description}`)
    .join("\n");
}

export async function buildEmailSemanticSegments(
  body: string,
  output: EmailIntakeAnalysisOutput,
): Promise<Array<Omit<EmailIntakeSemanticSegment, "embedding" | "embeddingStatus" | "embeddingModel" | "unresolvedReason">>> {
  const campaign = output.businessInterpretation.campaign;
  const drafts: SegmentDraft[] = [
    { section: "entire_email", content: body },
    { section: "executive_summary", content: [output.executiveBrief.whatHappened, output.executiveBrief.whyItMatters, output.executiveBrief.genuinelyNew, output.executiveBrief.strategySignal].join("\n") },
    { section: "positioning", content: [output.businessInterpretation.positioningStrategy.value, evidence(output, ["positioning_statement", "differentiator", "competitive_claim"])].filter(Boolean).join("\n") },
    { section: "pain_points", content: evidence(output, ["pain_point", "customer_problem"]) },
    { section: "themes", content: evidence(output, ["strategic_theme", "ai_messaging", "compliance_mention", "industry_focus"]) },
    { section: "campaign", content: [campaign.campaignType.value, campaign.primaryObjective.value, campaign.targetAudience.value, campaign.marketingMotion.value].filter(Boolean).join("\n") },
    { section: "products", content: [output.rawExtraction.products.join(", "), evidence(output, ["product_signal", "roadmap_hint"])].filter(Boolean).join("\n") },
    { section: "partnerships", content: evidence(output, ["partnership", "customer_reference"]) },
    { section: "market_beliefs", content: evidence(output, ["market_belief"]) },
    { section: "feature_signals", content: evidence(output, ["feature_signal", "technology_mention"]) },
  ];
  return Promise.all(drafts.filter((draft) => draft.content.trim()).map(async (draft) => ({
    ...draft,
    content: draft.content.trim(),
    contentHash: await sha256(draft.content.trim()),
  })));
}
