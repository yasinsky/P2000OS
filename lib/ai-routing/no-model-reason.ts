import type { CandidateScore } from "./contracts";

/** Reasons that make a connected model unusable for this task, in the order worth telling a person about. */
const CAUSES: Array<{ codes: string[]; text: string }> = [
  { codes: ["DATA_POLICY_RESTRICTION", "CONFIDENTIAL_DATA_PROVIDER_NOT_APPROVED"], text: "none is approved for this kind of content (private emails and uploads are kept away from free-tier models)" },
  { codes: ["TASK_BUDGET_EXCEEDED", "WORKFLOW_BUDGET_EXCEEDED", "COST_ESTIMATE_UNAVAILABLE"], text: "the task would exceed a budget or quota, or its cost could not be estimated" },
  { codes: ["MODEL_DISABLED", "PROVIDER_GLOBALLY_PROHIBITED", "MODEL_GLOBALLY_PROHIBITED", "PROVIDER_EXCLUDED_BY_TASK_OR_MODULE", "MODEL_EXCLUDED_BY_TASK_OR_MODULE", "MODEL_ECONOMY_ONLY"], text: "the models are switched off or reserved for other work in routing" },
  { codes: ["CONTEXT_LIMIT_EXCEEDED", "MAX_OUTPUT_TOKENS_EXCEEDED"], text: "the document is too large for them" },
  { codes: ["PROVIDER_UNAVAILABLE", "CONCURRENCY_LIMIT_REACHED"], text: "the provider is temporarily unavailable or busy" },
];

/**
 * Says why no model could run a task, from the per-model exclusion reasons the router already computes.
 * Models without a connected key (no adapter) are not counted as a cause, only as "nothing connected".
 */
export function explainNoEligibleModel(candidates: CandidateScore[]): string {
  const connected = candidates.filter((candidate) => !candidate.exclusionReasons.includes("PROVIDER_ADAPTER_UNAVAILABLE"));
  if (!connected.length) return "No AI key is connected, so no model is available to run this.";
  const reasons = new Set(connected.flatMap((candidate) => candidate.exclusionReasons));
  const found = CAUSES.filter((cause) => cause.codes.some((code) => reasons.has(code))).map((cause) => cause.text);
  return found.length
    ? `Connected AI models can't run this: ${found.join("; ")}.`
    : "Connected AI models can't run this task under the current routing rules.";
}
