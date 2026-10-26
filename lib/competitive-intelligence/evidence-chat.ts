import type { AiReasoningRouter } from "../ai-routing/router";
import { evidenceIdOf, type Statement } from "../statements";
import { CI_MODULE_ID, CiValidationError } from "./types";
import { MAX_CHAT_STATEMENTS, planChatInput, type ChatCoverage } from "../chat-coverage";

// "Ask about the evidence": a question answered only from the statements the
// person currently has in scope. The model never sees anything else, and every
// citation must be one of the statements it was given.

export { MAX_CHAT_STATEMENTS, MAX_QUESTION_CHARS } from "../chat-coverage";

const outputSchema = {
  type: "object",
  required: ["answer", "citations"],
  additionalProperties: false,
  properties: {
    answer: { type: "string", minLength: 1, maxLength: 2_000 },
    citations: { type: "array", maxItems: 12, items: { type: "string", maxLength: 120 } },
  },
} as const;

export type EvidenceChatAnswer = { answer: string; citations: string[] };
export const READING_TASKS = ["question", "summarize", "compare", "statements"] as const;
export type ReadingTask = (typeof READING_TASKS)[number];
const readingInstructions: Record<ReadingTask, string> = {
  question: "",
  summarize: "Summarize only the supplied excerpts in relation to the question. Separate supported facts from interpretation and explicitly identify unanswered parts.",
  compare: "Compare the named companies only on dimensions supported by the supplied excerpts. Identify missing coverage rather than treating silence as a difference.",
  statements: "Select the supplied statement ids that directly support the question. Explain relevance briefly in answer; citations are proposals for the user to review. Do not rewrite or fabricate source excerpts.",
};

export function validateEvidenceChatOutput(value: unknown, allowedIds: Set<string>): EvidenceChatAnswer | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.answer !== "string" || !candidate.answer.trim()) return null;
  if (!Array.isArray(candidate.citations) || candidate.citations.some((id) => typeof id !== "string" || !allowedIds.has(id))) return null;
  return { answer: candidate.answer.trim(), citations: [...new Set(candidate.citations as string[])] };
}

export async function answerEvidenceQuestion(
  question: string,
  statements: Statement[],
  dependencies: { router?: AiReasoningRouter; id?: () => string; task?: ReadingTask } = {},
): Promise<{ status: "completed" | "unresolved"; answer: string; citations: string[]; taskId: string | null; coverage: ChatCoverage }> {
  if (statements.length > MAX_CHAT_STATEMENTS) {
    throw new CiValidationError(`Select at most ${MAX_CHAT_STATEMENTS} statements for one answer.`, "CHAT_INPUT_LIMIT", 400);
  }
  const scoped = statements;
  const { coverage } = planChatInput(scoped);
  if (!scoped.length) {
    return { status: "unresolved", answer: "There are no statements in scope to answer from. Widen the filters or select more sources.", citations: [], taskId: null, coverage };
  }
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const taskId = (dependencies.id ?? (() => crypto.randomUUID()))();
  const allowed = new Set(scoped.map((statement) => statement.id));
  const result = await router.execute<Record<string, unknown>, EvidenceChatAnswer>({
    taskId,
    projectId: "pmm-os",
    moduleId: CI_MODULE_ID,
    workflowId: "ci-evidence-chat",
    taskKind: "reasoning",
    input: {
      question,
      statements: scoped.map((statement) => ({ id: statement.id, company: statement.companyName, source: statement.sourceTitle, text: statement.text })),
    },
    instructions: [
      "Answer the question strictly from the supplied statements about tracked companies.",
      "If the statements do not contain the answer, say so plainly; do not guess or use outside knowledge.",
      "Name the company each point is about. Be concise and write for a product marketing manager.",
      "List the ids of the statements you relied on in citations; use only ids that were supplied.",
      "Return concise user-facing reasoning, never hidden chain-of-thought.",
      ...(dependencies.task && dependencies.task !== "question" ? [readingInstructions[dependencies.task]] : []),
    ].join(" "),
    outputFormat: "structured",
    outputSchema,
    qualityTier: "standard",
    latencyPreference: "interactive",
    dataSensitivity: "confidential",
    expectedOutputTokens: 700,
    requiresJsonSchema: true,
    maxCostUsd: 0.05,
    maxLatencyMs: 45_000,
    validation: {
      schema: outputSchema,
      requiredFields: ["answer", "citations"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateEvidenceChatOutput(output, allowed) !== null,
        message: "Citations must be ids of the supplied statements.",
      }),
    },
    metadata: { instruction_version: dependencies.task && dependencies.task !== "question" ? "ci-evidence-reading-v1" : "ci-evidence-chat-v1", reading_task: dependencies.task ?? "question", statement_count: scoped.length, evidence_count: new Set(scoped.map((s) => evidenceIdOf(s.id))).size },
  });
  const parsed = result.status === "completed" || result.status === "completed_with_warnings"
    ? validateEvidenceChatOutput(result.output, allowed)
    : null;
  if (!parsed) {
    return {
      status: "unresolved",
      answer: result.unresolvedReason ? `I couldn't answer this: ${result.unresolvedReason}` : "I couldn't answer this from the statements in scope.",
      citations: [],
      taskId: result.taskId,
      coverage,
    };
  }
  return { status: "completed", ...parsed, taskId: result.taskId, coverage };
}
