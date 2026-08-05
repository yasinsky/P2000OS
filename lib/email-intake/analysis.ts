import type { AiReasoningRouter } from "../ai-routing/router";
import {
  buildEmailAnalysisTaskOptions,
  EMAIL_ANALYSIS_INSTRUCTION_VERSION,
  EMAIL_ANALYSIS_SCHEMA_VERSION,
  type EmailAnalysisSourceText,
  validateEmailAnalysisOutput,
} from "./analysis-output";
import {
  getSupabaseEmailIntakeRepository,
  type SupabaseEmailIntakeRepository,
} from "./supabase-repository";
import type {
  EmailIntakeAnalysisOutput,
  EmailIntakeBodyComment,
  EmailIntakeDetail,
  EmailIntakeNoteEntry,
} from "./types";

type EmailAnalysisRepository = Pick<
  SupabaseEmailIntakeRepository,
  | "getEmail"
  | "listNoteEntries"
  | "listBodyComments"
  | "listAnalyses"
  | "nextAnalysisVersion"
  | "insertAnalysis"
>;

export function buildEmailAnalysisSources(input: {
  email: Pick<EmailIntakeDetail, "bodyText">;
  notes: EmailIntakeNoteEntry[];
  comments: EmailIntakeBodyComment[];
}): EmailAnalysisSourceText {
  return {
    body: input.email.bodyText ?? "",
    note: input.notes.map((note) => note.noteText).join("\n\n"),
    comment: input.comments
      .map((comment) => `${comment.quotedText}\n${comment.commentText}`)
      .join("\n\n"),
  };
}

export async function regenerateEmailAnalysis(
  emailId: string,
  dependencies: {
    repository?: EmailAnalysisRepository;
    router?: AiReasoningRouter;
    now?: () => Date;
    id?: () => string;
  } = {},
) {
  const repository = dependencies.repository ?? await getSupabaseEmailIntakeRepository();
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const [email, notes, comments, priorAnalyses] = await Promise.all([
    repository.getEmail(emailId),
    repository.listNoteEntries(emailId),
    repository.listBodyComments(emailId),
    repository.listAnalyses(emailId),
  ]);
  if (!email) throw new Error("Email not found.");

  const sources = buildEmailAnalysisSources({ email, notes, comments });
  const taskId = id();
  const workflowId = `email-intake-analysis-${emailId}`;
  const result = await router.execute<Record<string, unknown>, EmailIntakeAnalysisOutput>({
    taskId,
    projectId: "pmm-os",
    moduleId: "email-intake",
    workflowId,
    workflowContext: {
      workflowId,
      stepName: "email-review-summary",
      stepNumber: 1,
      totalExpectedSteps: 1,
      workflowCostLimitUsd: 0.1,
    },
    taskKind: "summarization",
    input: {
      email: { subject: email.subject, body: sources.body },
      notes: notes.map((note) => ({ source: note.source, text: note.noteText })),
      comments: comments.map((comment) => ({
        quote: comment.quotedText,
        comment: comment.commentText,
      })),
    },
    instructions: [
      "Create a concise product-marketing review of this single email.",
      "Summarize what it is, explain any likely campaign, persona, or product relationship, and say plainly when no relationship evidence exists.",
      "Return bounded concrete next steps and key facts. Every key fact must copy an exact quote from the declared body, note, or comment source.",
      "Every next-step basis must be null or an exact quote from the supplied body, notes, or comments.",
      "Use only the supplied email evidence and never infer facts from outside knowledge.",
    ].join(" "),
    ...buildEmailAnalysisTaskOptions(sources),
    metadata: {
      email_id: emailId,
      instruction_version: EMAIL_ANALYSIS_INSTRUCTION_VERSION,
      schema_version: EMAIL_ANALYSIS_SCHEMA_VERSION,
    },
  });

  const version = await repository.nextAnalysisVersion(emailId);
  const supersedesId = priorAnalyses[0]?.id ?? null;
  const generatedAt = now().toISOString();
  const parsed = result.status === "completed" || result.status === "completed_with_warnings"
    ? validateEmailAnalysisOutput(result.output, sources)
    : null;

  if (!parsed) {
    const unresolvedReason = result.status === "completed" || result.status === "completed_with_warnings"
      ? "The AI output did not pass deterministic email-evidence validation."
      : result.unresolvedReason ?? "AI summary generation is not configured or could not complete.";
    const analysisId = await repository.insertAnalysis({
      emailId,
      version,
      status: "unresolved",
      output: {},
      confidence: 0,
      instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION,
      schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION,
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      policyVersion: result.routing.policyVersion,
      unresolvedReason,
      supersedesId,
      generatedAt,
    });
    return { status: "unresolved" as const, analysisId, version, unresolvedReason };
  }

  const analysisId = await repository.insertAnalysis({
    emailId,
    version,
    status: "completed",
    output: parsed as unknown as Record<string, unknown>,
    confidence: 1,
    instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION,
    schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION,
    taskId: result.taskId,
    feedbackToken: result.feedbackToken ?? null,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    policyVersion: result.routing.policyVersion,
    unresolvedReason: null,
    supersedesId,
    generatedAt,
  });
  return { status: "completed" as const, analysisId, version, output: parsed };
}
