import type { AiReasoningRouter } from "../ai-routing/router";
import {
  buildEmailAnalysisTaskOptions,
  EMAIL_ANALYSIS_INSTRUCTION_VERSION,
  EMAIL_ANALYSIS_SCHEMA_VERSION,
  type EmailAnalysisSourceText,
  validateEmailAnalysisOutput,
} from "./analysis-output";
import { extractPreservedEmailArtifacts, type EmailRawArtifactInput } from "./raw-evidence";
import { redactLinksForAnalysis } from "./link-redaction";
import { buildEmailSemanticSegments } from "./semantic-index";
import {
  getSupabaseEmailIntakeRepository,
  type SupabaseEmailIntakeRepository,
} from "./supabase-repository";
import type {
  EmailIntakeAnalysisOutput,
  EmailIntakeBodyComment,
  EmailIntakeDetail,
  EmailIntakeNoteEntry,
  EmailIntakeRawLink,
  EmailIntakeSemanticSegment,
} from "./types";

type EmailAnalysisRepository = Pick<
  SupabaseEmailIntakeRepository,
  "getEmail" | "listNoteEntries" | "listBodyComments" | "listAnalyses" | "nextAnalysisVersion" | "insertAnalysis"
> & Partial<Pick<SupabaseEmailIntakeRepository, "getRawSource" | "listPriorCompanyAnalyses" | "persistAnalysisArtifacts">>;

// sources.body is the AI-facing body: every deterministic link's own URL is
// excluded (see link-redaction.ts) so a body dominated by long ESP
// tracking-redirect URLs doesn't blow the analysis latency budget or the
// chat cost estimate on pure token bloat. The stored, preserved raw source
// is never touched by this — only what gets sent to the model.
export function buildEmailAnalysisSources(input: {
  email: Pick<EmailIntakeDetail, "bodyText">;
  notes: EmailIntakeNoteEntry[];
  comments: EmailIntakeBodyComment[];
  links?: EmailIntakeRawLink[];
}): EmailAnalysisSourceText {
  const rawBody = input.email.bodyText ?? "";
  const body = input.links?.length ? redactLinksForAnalysis(rawBody, input.links).text : rawBody;
  return {
    body,
    note: input.notes.map((note) => note.noteText).join("\n\n"),
    comment: input.comments.map((comment) => `${comment.quotedText}\n${comment.commentText}`).join("\n\n"),
  };
}

export async function loadRawArtifacts(
  repository: { getRawSource?: SupabaseEmailIntakeRepository["getRawSource"] },
  emailId: string,
): Promise<EmailRawArtifactInput> {
  if (!repository.getRawSource) return { links: [], images: [], attachments: [] };
  try {
    const raw = await repository.getRawSource(emailId);
    return raw ? await extractPreservedEmailArtifacts(raw.bytes) : { links: [], images: [], attachments: [] };
  } catch {
    return { links: [], images: [], attachments: [] };
  }
}

function validEmbeddingBatch(value: unknown, count: number): value is number[][] {
  return Array.isArray(value)
    && value.length === count
    && value.every((vector) => Array.isArray(vector) && vector.length === 1536 && vector.every((item) => typeof item === "number" && Number.isFinite(item)));
}

async function embedSegments(input: {
  router: AiReasoningRouter;
  emailId: string;
  workflowId: string;
  taskId: string;
  segments: Awaited<ReturnType<typeof buildEmailSemanticSegments>>;
}): Promise<EmailIntakeSemanticSegment[]> {
  if (!input.segments.length) return [];
  const result = await input.router.execute<{ inputs: string[] }, number[][]>({
    taskId: `${input.taskId}-embeddings`,
    projectId: "pmm-os",
    moduleId: "email-intake",
    workflowId: input.workflowId,
    workflowContext: { workflowId: input.workflowId, parentTaskId: input.taskId, stepName: "semantic-index", stepNumber: 2, totalExpectedSteps: 2, workflowCostLimitUsd: 0.25 },
    taskKind: "embedding",
    input: { inputs: input.segments.map((segment) => segment.content) },
    instructions: "Create one semantic embedding for each supplied competitive-intelligence segment, preserving input order.",
    outputFormat: "json",
    qualityTier: "economy",
    latencyPreference: "background",
    dataSensitivity: "confidential",
    expectedOutputTokens: 1,
    maxCostUsd: 0.05,
    maxLatencyMs: 45_000,
    preferredProviders: ["openai"],
    validation: {
      requireNonEmpty: true,
      customValidator: (output: unknown) => ({ passed: validEmbeddingBatch(output, input.segments.length), message: "Embedding output must contain one finite 1536-dimension vector per semantic segment." }),
    },
    metadata: { email_id: input.emailId, segment_count: input.segments.length, schema_version: EMAIL_ANALYSIS_SCHEMA_VERSION },
  });
  const completed = (result.status === "completed" || result.status === "completed_with_warnings") && validEmbeddingBatch(result.output, input.segments.length);
  return input.segments.map((segment, index) => ({
    ...segment,
    embedding: completed ? result.output![index]! : null,
    embeddingStatus: completed ? "completed" : "unresolved",
    embeddingModel: completed ? result.selectedModelId ?? null : null,
    unresolvedReason: completed ? null : result.unresolvedReason ?? "No approved embedding model was available.",
  }));
}

export async function regenerateEmailAnalysis(
  emailId: string,
  dependencies: { repository?: EmailAnalysisRepository; router?: AiReasoningRouter; now?: () => Date; id?: () => string } = {},
) {
  const repository = dependencies.repository ?? await getSupabaseEmailIntakeRepository();
  const router = dependencies.router ?? (await import("../ai-routing/service")).getServerAiRouter();
  const now = dependencies.now ?? (() => new Date());
  const id = dependencies.id ?? (() => crypto.randomUUID());
  const [email, notes, comments, priorAnalyses, rawArtifacts] = await Promise.all([
    repository.getEmail(emailId), repository.listNoteEntries(emailId), repository.listBodyComments(emailId), repository.listAnalyses(emailId), loadRawArtifacts(repository, emailId),
  ]);
  if (!email) throw new Error("Email not found.");
  const companyHistory = repository.listPriorCompanyAnalyses
    ? await repository.listPriorCompanyAnalyses({ emailId, senderEmail: email.originalSenderEmail, limit: 12 })
    : [];
  const sources = buildEmailAnalysisSources({ email, notes, comments, links: rawArtifacts.links });
  const taskId = id();
  const workflowId = `email-intake-competitive-analysis-${emailId}`;
  const result = await router.execute<Record<string, unknown>, EmailIntakeAnalysisOutput>({
    taskId, projectId: "pmm-os", moduleId: "email-intake", workflowId,
    workflowContext: { workflowId, stepName: "competitive-evidence-extraction", stepNumber: 1, totalExpectedSteps: 2, workflowCostLimitUsd: 0.25 },
    taskKind: "extraction",
    input: {
      currentEmail: {
        id: email.id, senderName: email.originalSenderName, senderEmail: email.originalSenderEmail,
        subject: email.subject, publicationDate: email.sentAt, body: sources.body,
        deterministicLinks: rawArtifacts.links, deterministicImages: rawArtifacts.images,
        deterministicAttachments: rawArtifacts.attachments,
      },
      analystNotes: notes.map((note) => ({ source: note.source, text: note.noteText })),
      analystComments: comments.map((comment) => ({ quote: comment.quotedText, comment: comment.commentText })),
      priorCompanyEmails: companyHistory.map((prior) => ({
        emailId: prior.emailId, subject: prior.subject, sentAt: prior.sentAt,
        executiveBrief: prior.output.executiveBrief, evidenceObjects: prior.output.evidenceObjects,
        narrative: prior.output.narrative,
      })),
    },
    instructions: [
      "Analyze the current marketing email as competitive-intelligence evidence, not as a document to summarize.",
      "Layer 1 is factual extraction only. Copy deterministic links, images, attachments, sender, subject, and date exactly; do not interpret them.",
      "Layer 2 infers campaign purpose, funnel stage, personas, industries, buying committee, maturity, business goals, messaging, positioning, competitive narrative, and likely KPI. Every inference must have a 0–1 confidence and a concrete uncertainty note when confidence is below 0.75.",
      "Layer 3 creates independent reusable evidence objects. Normalize recurring pain points and themes. Separate explicit claims from inferred positioning, current capabilities from roadmap hints, and educational content from product announcements.",
      "Every evidence object supportingQuote and sourceParagraph must be exact verbatim substrings of currentEmail.body. Every graph edge evidenceQuote must be null or an exact current-email quote.",
      "Use priorCompanyEmails only to determine whether the current message continues, reinforces, shifts, or introduces a narrative. List only supplied prior email IDs. Build an ordered timeline using those IDs and the literal ID current for this email. If none exist, use first_observation.",
      "Create graph nodes and edges across company, campaign, products, partners, themes, personas, industries, pain points, features, and market beliefs. Edge endpoints must reference node IDs in this output.",
      "The executive brief must answer what happened, why it matters, what is genuinely new, what to track, and what the email reveals about strategy. Never invent missing information; return null and uncertainty instead.",
      "Analyst notes/comments are contextual hints only and must never be represented as sender claims or quoted as competitive evidence.",
    ].join(" "),
    ...buildEmailAnalysisTaskOptions(sources),
    metadata: { email_id: emailId, instruction_version: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schema_version: EMAIL_ANALYSIS_SCHEMA_VERSION, prior_company_email_count: companyHistory.length },
  });
  const version = await repository.nextAnalysisVersion(emailId);
  const supersedesId = priorAnalyses[0]?.id ?? null;
  const generatedAt = now().toISOString();
  const parsed = result.status === "completed" || result.status === "completed_with_warnings" ? validateEmailAnalysisOutput(result.output, sources) : null;
  if (!parsed) {
    const unresolvedReason = result.status === "completed" || result.status === "completed_with_warnings"
      ? "The AI output did not pass deterministic competitive-evidence validation."
      : result.unresolvedReason ?? "Competitive analysis is not configured or could not complete.";
    const analysisId = await repository.insertAnalysis({ emailId, version, status: "unresolved", output: {}, confidence: 0, instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION, taskId: result.taskId, feedbackToken: result.feedbackToken ?? null, providerId: result.selectedProviderId ?? null, modelId: result.selectedModelId ?? null, policyVersion: result.routing.policyVersion, unresolvedReason, supersedesId, generatedAt });
    return { status: "unresolved" as const, analysisId, version, unresolvedReason };
  }
  const segmentDrafts = await buildEmailSemanticSegments(sources.body, parsed);
  const semanticSegments = repository.persistAnalysisArtifacts
    ? await embedSegments({ router, emailId, workflowId, taskId, segments: segmentDrafts })
    : [];
  const analysisId = await repository.insertAnalysis({ emailId, version, status: "completed", output: parsed as unknown as Record<string, unknown>, confidence: parsed.executiveBrief.confidence, instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION, taskId: result.taskId, feedbackToken: result.feedbackToken ?? null, providerId: result.selectedProviderId ?? null, modelId: result.selectedModelId ?? null, policyVersion: result.routing.policyVersion, unresolvedReason: null, supersedesId, generatedAt });
  if (analysisId && repository.persistAnalysisArtifacts) {
    await repository.persistAnalysisArtifacts({ emailId, analysisId, output: parsed, semanticSegments });
  }
  return { status: "completed" as const, analysisId, version, output: parsed, semanticSegments };
}
