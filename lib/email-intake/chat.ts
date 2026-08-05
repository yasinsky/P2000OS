import type { AiReasoningRouter } from "../ai-routing/router";
import { buildEmailAnalysisSources } from "./analysis";
import {
  getSupabaseEmailIntakeRepository,
  type SupabaseEmailIntakeRepository,
} from "./supabase-repository";

const emailChatOutputSchema = {
  type: "object",
  required: ["answer", "suggestedCommentText", "supportingQuote"],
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
  },
} as const;

export type EmailChatOutput = {
  answer: string;
  suggestedCommentText: string | null;
  supportingQuote: string | null;
};

type EmailChatRepository = Pick<
  SupabaseEmailIntakeRepository,
  | "getEmail"
  | "listNoteEntries"
  | "listBodyComments"
  | "listChatMessages"
  | "insertChatMessage"
>;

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
  return {
    answer: candidate.answer.trim(),
    suggestedCommentText: suggestion || null,
    supportingQuote: quote || null,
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
  const [email, notes, comments, history] = await Promise.all([
    repository.getEmail(emailId),
    repository.listNoteEntries(emailId),
    repository.listBodyComments(emailId),
    repository.listChatMessages(emailId),
  ]);
  if (!email) throw new Error("Email not found.");

  const sources = buildEmailAnalysisSources({ email, notes, comments });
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
      recentChat: [
        ...history.slice(-20).map((message) => ({ role: message.role, content: message.content })),
        { role: "user", content: question },
      ],
    },
    instructions: [
      "Answer the user's question strictly from this email body, its notes, comments, and recent chat.",
      "If the answer is not present, explicitly say that it is not present; do not guess or use outside knowledge.",
      "Optionally suggest one concise fact worth saving as a comment.",
      "When suggesting a comment, also copy one exact supporting quote from the supplied evidence; otherwise return null for both suggestion fields.",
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
      requiredFields: ["answer", "suggestedCommentText", "supportingQuote"],
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({
        passed: validateEmailChatOutput(output, corpus) !== null,
        message: "Suggested comments must carry an exact quote from this email's evidence.",
      }),
    },
    metadata: { email_id: emailId, instruction_version: "email-chat-instructions-v1" },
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
  };
  const assistantMessage = await repository.insertChatMessage({
    emailId,
    role: "assistant",
    content: safeOutput.answer,
    suggestedCommentText: safeOutput.suggestedCommentText,
    suggestedQuotedText: safeOutput.supportingQuote,
    aiTaskId: result.taskId,
  });
  return {
    status: parsed ? "completed" as const : "unresolved" as const,
    userMessage,
    assistantMessage,
  };
}
