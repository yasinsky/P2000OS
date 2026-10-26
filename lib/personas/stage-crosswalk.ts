import type { CiBuyingStageSlug } from "../competitive-intelligence/stage-prior";
import type { JOURNEY_STAGES } from "./types";

type JourneyStageId = (typeof JOURNEY_STAGES)[number][0];

// Related content, not a classification conversion or a persona-to-Signal relation.
export const JOURNEY_CONTENT_CROSSWALK: Record<JourneyStageId, { stages: CiBuyingStageSlug[]; explanation: string }> = {
  need: { stages: ["problem_identification"], explanation: "Related problem-framing content; a committee contribution is not a content classification." },
  alignment: { stages: [], explanation: "Unmapped: internal alignment can happen throughout the committee journey." },
  consideration: { stages: ["solution_exploration"], explanation: "Related solution-discovery content, not a claim that the persona is targeted by it." },
  evaluation: { stages: ["supplier_selection"], explanation: "Related vendor-comparison content; committee evaluation may also span other stages." },
  "business-case": { stages: [], explanation: "Unmapped: business-case work spans requirements, validation and purchase." },
  review: { stages: ["validation_consensus"], explanation: "Related validation content; procurement and security are only part of this broader content stage." },
  decision: { stages: [], explanation: "Unmapped: sign-off is a committee milestone, not equivalent to purchase and onboarding content." },
  implementation: { stages: ["purchase_onboarding", "adoption_use"], explanation: "Related onboarding and adoption content; implementation spans both, not one equivalent stage." },
  renewal: { stages: ["renewal_expansion"], explanation: "Related renewal content; the matching name does not establish persona targeting." },
};

export function relatedStageHref(stage: CiBuyingStageSlug) {
  return `/exploration?tab=signals&scope=all&market=1&stage=${stage}`;
}
