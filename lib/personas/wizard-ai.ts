import type { AiReasoningRouter } from "../ai-routing/router";
import { PersonaError } from "./knowledge";
import { JOURNEY_STAGES, TOPICS, type PersonaSource } from "./types";
import { WIZARD_AI_MAX_COST_USD, WIZARD_MAX_CLAIMS, aiPayload, applyAiDraft, coverage, type AiDraftOutput, type WizardDraft } from "./wizard";

// Server only: the one model call of the wizard. The model proposes; nothing it says becomes
// knowledge until its excerpt is found in the cited document and the person accepts the claim.

export const PERSONAS_MODULE_ID = "personas";
/** Above the 30-second ceiling of the standard tier; the person waits on this one call. */
export const WIZARD_AI_MAX_LATENCY_MS = 180_000;
const short = (max: number) => ({ type: "string", maxLength: max });
const strings = (items: number, max: number) => ({ type: "array", maxItems: items, items: short(max) });

export const personaDraftOutputSchema = {
  type: "object", additionalProperties: false,
  required: ["summary", "primaryPainPoint", "primaryValueAngle", "buyingRoles", "stakeholders", "companyCharacteristics", "claims", "purchaseCycle"],
  properties: {
    summary: short(900), primaryPainPoint: short(400), primaryValueAngle: short(400),
    buyingRoles: strings(6, 40), stakeholders: strings(12, 60),
    companyCharacteristics: { type: "array", maxItems: 10, items: { type: "object", additionalProperties: false, required: ["name", "value"], properties: { name: short(40), value: short(240) } } },
    claims: {
      type: "array", maxItems: WIZARD_MAX_CLAIMS,
      items: {
        type: "object", additionalProperties: false, required: ["category", "title", "content", "kind", "confidence", "documentId", "excerpt"],
        properties: {
          category: { type: "string", enum: Object.keys(TOPICS) }, title: short(120), content: short(900),
          kind: { type: "string", enum: ["observation", "inference"] }, confidence: { type: "string", enum: ["high", "medium", "low"] },
          documentId: short(8), excerpt: short(500),
        },
      },
    },
    purchaseCycle: {
      type: "array", maxItems: JOURNEY_STAGES.length,
      items: { type: "object", additionalProperties: false, required: ["stepId", "roles", "contribution"],
        properties: { stepId: { type: "string", enum: JOURNEY_STAGES.map(([id]) => id) }, roles: strings(4, 40), contribution: short(400) } },
    },
  },
} as const;

function instructions(draft: WizardDraft) {
  const buyer = draft.frame.kind === "buyer";
  return [
    `You are helping a product marketing manager build a research-backed persona of a ${buyer ? "B2B buyer (a member of a buying committee)" : "B2B end user who uses the product but does not buy it"}.`,
    "Use only the supplied documents. Never use outside knowledge and never describe an individual: generalise across documents to the role.",
    "Documents of type cv had names and contact details removed; do not try to recover them.",
    `Write claims: each is one specific, useful statement about the role under one topic (${Object.entries(TOPICS).map(([key, label]) => `${key} = ${label}`).join("; ")}).`,
    "Every claim cites exactly one documentId and an excerpt copied character for character from that document (one or two sentences, at most 400 characters, no ellipsis, no paraphrase). A claim without a verbatim excerpt will be discarded.",
    "kind is observation when the document states it directly and inference when you generalised or interpreted. confidence is high only when several documents agree.",
    `Prefer claims supported across several documents; aim for 12 to 24 claims over at least five topics, at most ${WIZARD_MAX_CLAIMS}. Leave a topic out rather than guess.`,
    "summary: two or three sentences on who this role is and what they are accountable for. primaryPainPoint and primaryValueAngle: one sentence each, empty string if the documents do not support one.",
    "companyCharacteristics: short facts about the kind of company this role works in (for example size, listing status, region, reporting complexity), only where documents show them.",
    buyer
      ? `buyingRoles: this role's likely parts in a purchase (for example decision-maker, budget owner, champion, evaluator, influencer, user). stakeholders: other roles around the decision. purchaseCycle: only stages where the documents suggest a contribution, with stepId from (${JOURNEY_STAGES.map(([id, label]) => `${id} = ${label}`).join("; ")}).`
      : "buyingRoles and purchaseCycle must be empty arrays. stakeholders: the roles this person works with day to day.",
    "Return concise structured output, never hidden chain-of-thought.",
  ].join(" ");
}

export async function runPersonaDraft(
  draft: WizardDraft, sources: PersonaSource[],
  dependencies: { router?: AiReasoningRouter; id?: () => string; now?: () => string } = {},
): Promise<WizardDraft> {
  const newId = dependencies.id ?? (() => crypto.randomUUID());
  const payload = aiPayload(sources, draft.sources);
  if (!payload.documents.length) throw new PersonaError("Add at least one document before drafting.");
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const result = await router.execute<Record<string, unknown>, AiDraftOutput>({
    taskId: newId(), projectId: "pmm-os", moduleId: PERSONAS_MODULE_ID, workflowId: "persona-wizard-draft", taskKind: "extraction",
    input: {
      persona: { ...draft.frame },
      evidence: coverage(draft.sources).rows.filter((row) => row.count).map((row) => ({ type: row.type, documents: row.count })),
      documents: payload.documents.map(({ id, type, title, text }) => ({ id, type, title, text })),
    },
    instructions: instructions(draft),
    // The "standard" tier caps a call at 30 seconds, which a full persona draft exceeds: it timed out in
    // production. Like the other long extractions, this runs on the "high" tier with a 180-second ceiling.
    outputFormat: "structured", outputSchema: personaDraftOutputSchema, qualityTier: "high", latencyPreference: "background",
    dataSensitivity: "confidential", expectedOutputTokens: 6000, requiresJsonSchema: true,
    maxCostUsd: WIZARD_AI_MAX_COST_USD, maxLatencyMs: WIZARD_AI_MAX_LATENCY_MS,
    validation: { schema: personaDraftOutputSchema, requiredFields: ["summary", "claims"], requireNonEmpty: true },
    metadata: { instruction_version: "persona-wizard-draft-v1", documents: payload.documents.length, chars: payload.chars, kind: draft.frame.kind },
  });
  if ((result.status !== "completed" && result.status !== "completed_with_warnings") || !result.output) {
    throw new PersonaError(`The draft could not be produced: ${result.unresolvedReason ?? "the model's answer could not be used"}. Nothing was changed; your documents are still here.`, 502);
  }
  return applyAiDraft(draft, result.output, payload, sources,
    { taskId: result.taskId ?? null, model: result.selectedModelId ?? null, costUsd: result.usage?.providerReportedCostUsd ?? result.usage?.estimatedCostUsd ?? null },
    newId, (dependencies.now ?? (() => new Date().toISOString()))());
}
