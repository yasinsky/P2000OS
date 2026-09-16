import type { AiReasoningRouter } from "../ai-routing/router";
import { buildEmailAnalysisSources, loadRawArtifacts } from "./analysis";
import { normalizeEmailAddress } from "./parser";
import {
  getSupabaseEmailIntakeRepository,
  type SupabaseEmailIntakeRepository,
} from "./supabase-repository";

const PATTERN_TYPES = ["not_company", "company_override", "instruction"] as const;

const emailChatOutputSchema = {
  type: "object",
  required: [
    "answer",
    "suggestedCommentText",
    "supportingQuote",
    "suggestedPatternType",
    "suggestedPatternInstruction",
  ],
  additionalProperties: false,
  properties: {
    answer: { type: "string", minLength: 1, maxLength: 2_000 },
    suggestedCommentText: {
      anyOf: [
        { type: "string", maxLength: 1_000 },
        { type: "null" },
      ],
    },
    supportingQuote: {
      anyOf: [
        { type: "string", maxLength: 1_000 },
        { type: "null" },
      ],
    },
    suggestedPatternType: {
      anyOf: [
        { type: "string", enum: [...PATTERN_TYPES] },
        { type: "null" },
      ],
    },
    suggestedPatternInstruction: {
      anyOf: [
        { type: "string", maxLength: 2_000 },
        { type: "null" },
      ],
    },
  },
} as const;

export type EmailChatOutput = {
  answer: string;
  suggestedCommentText: string | null;
  supportingQuote: string | null;
  suggestedPatternType: "not_company" | "company_override" | "instruction" | null;
  suggestedPatternInstruction: string | null;
};

type EmailChatRepository = Pick<
  SupabaseEmailIntakeRepository,
  | "getEmail"
  | "listNoteEntries"
  | "listBodyComments"
  | "listChatMessages"
  | "insertChatMessage"
  | "listSenderPatternsForSender"
> & Partial<Pick<SupabaseEmailIntakeRepository, "getRawSource">>;

export function validateEmailChatOutput(value: unknown, corpus: string): EmailChatOutput | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.answer !== "string" || !candidate.answer.trim()) return null;
  const suggestion = candidate.suggestedCommentText == null
    ? null
    : typeof candidate.suggestedCommentText === "string"
      ? candidate.suggestedCommentText.trim()
      : undefined;
  const quote = candidate.supportingQuote == null
    ? null
    : typeof candidate.supportingQuote === "string"
      ? candidate.supportingQuote.trim()
      : undefined;
  if (suggestion === undefined || quote === undefined) return null;
  if (Boolean(suggestion) !== Boolean(quote)) return null;
  if (quote && !corpus.includes(quote)) return null;
  const patternType = candidate.suggestedPatternType == null
    ? null
    : PATTERN_TYPES.includes(candidate.suggestedPatternType as (typeof PATTERN_TYPES)[number])
      ? (candidate.suggestedPatternType as (typeof PATTERN_TYPES)[number])
      : undefined;
  const patternInstruction = candidate.suggestedPatternInstruction == null
    ? null
    : typeof candidate.suggestedPatternInstruction === "string"
      ? candidate.suggestedPatternInstruction.trim()
      : undefined;
  if (patternType === undefined || patternInstruction === undefined) return null;
  if (Boolean(patternType) !== Boolean(patternInstruction)) return null;
  return {
    answer: candidate.answer.trim(),
    suggestedCommentText: suggestion || null,
    supportingQuote: quote || null,
    suggestedPatternType: patternType || null,
    suggestedPatternInstruction: patternInstruction || null,
  };
}

export async function submitEmailChatTurn(
  emailId: string,
  question: string,
  dependencies: {
    repository?: EmailChatRepository;
    router?: AiReasoningRouter;
    id?: () => string;
  } = {},
) {
  const repository = dependencies.repository ?? await getSupabaseEmailIntakeRepository();
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const [email, notes, comments, history, rawArtifacts] = await Promise.all([
    repository.getEmail(emailId),
    repository.listNoteEntries(emailId),
    repository.listBodyComments(emailId),
    repository.listChatMessages(emailId),
    loadRawArtifacts(repository, emailId),
  ]);
  if (!email) throw new Error("Email not found.");
  const existingPatterns = email.originalSenderEmail
    ? await repository.listSenderPatternsForSender(normalizeEmailAddress(email.originalSenderEmail))
    : [];

  const sources = buildEmailAnalysisSources({ email, notes, comments, links: rawArtifacts.links });
  const corpus = `${sources.body}\n${sources.note}\n${sources.comment}`;
  const userMessage = await repository.insertChatMessage({
    emailId,
    role: "user",
    content: question,
    suggestedCommentText: null,
    suggestedQuotedText: null,
    aiTaskId: null,
  });
  const taskId = id();
  const workflowId = `email-intake-chat-${emailId}`;
  const result = await router.execute<Record<string, unknown>, EmailChatOutput>({
    taskId,
    projectId: "pmm-os",
    moduleId: "email-intake",
    workflowId,
    taskKind: "reasoning",
    input: {
      email: { subject: email.subject, body: sources.body },
      notes: notes.map((note) => note.noteText),
      comments: comments.map((comment) => ({ quote: comment.quotedText, comment: comment.commentText })),
      rememberedSenderPatterns: existingPatterns.map((pattern) => ({
        patternType: pattern.patternType,
        instruction: pattern.instruction,
      })),
      recentChat: [
        ...history.slice(-20).map((message) => ({ role: message.role, content: message.content })),
        { role: "user", content: question },
      ],
    },
    instructions: [
      "Answer the user's question strictly from this email body, its notes, comments, and recent chat.",
      "If the answer is not present, explicitly say that it is not present; do not guess or use outside knowledge.",
      "Always follow every rememberedSenderPatterns instruction exactly - for example, a not_company pattern means never treat this sender as that company, and any instruction pattern is a standing correction from the user.",
      "Optionally suggest one concise fact worth saving as a comment.",
      "When suggesting a comment, also copy one exact supporting quote from the supplied evidence; otherwise return null for both suggestion fields.",
      "When the user states a correction about who this sender really is, or a rule for how to treat this sender in future, suggest it as suggestedPatternType (not_company, company_override, or instruction) with a concise suggestedPatternInstruction; otherwise return null for both pattern fields. This only ever suggests - it never saves the pattern itself.",
      "Return concise user-facing reasoning, never hidden chain-of-thought.",
    ].join(" "),
    outputFormat: "structured",
    outputSchema: emailChatOutputSchema,
    qualityTier: "standard",
    latencyPreference: "interactive",
    dataSensitivity: "confidential",
    expectedOutputTokens: 800,
    requiresJsonSchema: true,
    maxCostUsd: 0.05,
    maxLatencyMs: 45_000,
    validation: {
      schema: emailChatOutputSchema,
      requiredFields: ["answer", "suggestedCommentText", "supportingQuote", "suggestedPatternType", "suggestedPatternInstruction"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateEmailChatOutput(output, corpus) !== null,
        message: "Suggested comments must carry an exact quote from this email's evidence.",
      }),
    },
    metadata: { email_id: emailId, instruction_version: "email-chat-instructions-v2" },
  });

  const parsed = result.status === "completed" || result.status === "completed_with_warnings"
    ? validateEmailChatOutput(result.output, corpus)
    : null;
  const safeOutput = parsed ?? {
    answer: result.unresolvedReason
      ? `I couldn't answer this turn: ${result.unresolvedReason}`
      : "I couldn't answer this turn from the available email evidence.",
    suggestedCommentText: null,
    supportingQuote: null,
    suggestedPatternType: null,
    suggestedPatternInstruction: null,
  };
  const assistantMessage = await repository.insertChatMessage({
    emailId,
    role: "assistant",
    content: safeOutput.answer,
    suggestedCommentText: safeOutput.suggestedCommentText,
    suggestedQuotedText: safeOutput.supportingQuote,
    aiTaskId: result.taskId,
    suggestedPatternType: safeOutput.suggestedPatternType,
    suggestedPatternInstruction: safeOutput.suggestedPatternInstruction,
  });
  return {
    status: parsed ? "completed" as const : "unresolved" as const,
    userMessage,
    assistantMessage,
  };
}
