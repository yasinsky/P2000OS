import type { AiReasoningRouter } from "../ai-routing/router";
import {
  buildEmailAnalysisPart1TaskOptions,
  buildEmailAnalysisPart2TaskOptions,
  EMAIL_ANALYSIS_INSTRUCTION_VERSION,
  EMAIL_ANALYSIS_SCHEMA_VERSION,
  type EmailAnalysisPart1Output,
  type EmailAnalysisPart2Output,
  type EmailAnalysisSourceText,
  validateEmailAnalysisPart1,
  validateEmailAnalysisPart2,
} from "./analysis-output";
import { extractPreservedEmailArtifacts, type EmailRawArtifactInput } from "./raw-evidence";
import { redactLinksForAnalysis } from "./link-redaction";
import { buildEmailSemanticSegments } from "./semantic-index";
import { buildSenderProfile } from "./sender-profile";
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
> & Partial<Pick<
  SupabaseEmailIntakeRepository,
  "getRawSource" | "listPriorCompanyAnalyses" | "persistAnalysisArtifacts"
  | "listFeedbackEventsForSender" | "listSenderPatternsForSender"
>>;

// What the user has already corrected or instructed for this sender, as
// few-shot context: the model should not re-make a judgement the user has
// explicitly overruled before.
export async function loadSenderGuidance(
  repository: Pick<EmailAnalysisRepository, "listFeedbackEventsForSender" | "listSenderPatternsForSender">,
  senderEmail: string | null,
  limit = 6,
) {
  if (!senderEmail) return { corrections: [], instructions: [] };
  try {
    const [events, patterns] = await Promise.all([
      repository.listFeedbackEventsForSender?.(senderEmail, 50) ?? [],
      repository.listSenderPatternsForSender?.(senderEmail) ?? [],
    ]);
    return {
      corrections: buildSenderProfile({ senderEmailNormalized: senderEmail, events, links: [], correctionLimit: limit })
        .recentCorrections
        .map((correction) => ({
          what: correction.eventType,
          field: correction.target,
          from: correction.before,
          to: correction.after,
        })),
      instructions: patterns
        .filter((pattern) => pattern.patternType === "instruction" || pattern.patternType === "not_company")
        .slice(0, limit)
        .map((pattern) => pattern.instruction),
    };
  } catch {
    // Guidance is an enhancement; analysis must still run without it.
    return { corrections: [], instructions: [] };
  }
}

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
    workflowContext: { workflowId: input.workflowId, parentTaskId: input.taskId, stepName: "semantic-index", stepNumber: 3, totalExpectedSteps: 3, workflowCostLimitUsd: 0.35 },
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
  const senderGuidance = await loadSenderGuidance(repository, email.originalSenderEmail);
  const sources = buildEmailAnalysisSources({ email, notes, comments, links: rawArtifacts.links });
  const workflowId = `email-intake-competitive-analysis-${emailId}`;
  const version = await repository.nextAnalysisVersion(emailId);
  const supersedesId = priorAnalyses[0]?.id ?? null;
  const generatedAt = now().toISOString();

  const currentEmail = {
    id: email.id, senderName: email.originalSenderName, senderEmail: email.originalSenderEmail,
    subject: email.subject, publicationDate: email.sentAt, body: sources.body,
    deterministicLinks: rawArtifacts.links, deterministicImages: rawArtifacts.images,
    deterministicAttachments: rawArtifacts.attachments,
  };
  const analystNotes = notes.map((note) => ({ source: note.source, text: note.noteText }));
  const analystComments = comments.map((comment) => ({ quote: comment.quotedText, comment: comment.commentText }));
  const priorCompanyEmails = companyHistory.map((prior) => ({
    emailId: prior.emailId, subject: prior.subject, sentAt: prior.sentAt,
    executiveBrief: prior.output.executiveBrief, evidenceObjects: prior.output.evidenceObjects,
    narrative: prior.output.narrative,
  }));

  // Split into two sequential calls so a single provider attempt never has to generate the full
  // ~12k-token combined payload at once - that was the actual production timeout (output
  // generation time for a large, deeply nested structured completion), independent of input size.
  const part1TaskId = id();
  const part1Result = await router.execute<Record<string, unknown>, EmailAnalysisPart1Output>({
    taskId: part1TaskId, projectId: "pmm-os", moduleId: "email-intake", workflowId,
    workflowContext: { workflowId, stepName: "competitive-evidence-extraction-layer1", stepNumber: 1, totalExpectedSteps: 3, workflowCostLimitUsd: 0.35 },
    taskKind: "extraction",
    input: { currentEmail, analystNotes, analystComments, senderGuidance },
    instructions: [
      "Analyze the current marketing email as competitive-intelligence evidence, not as a document to summarize.",
      "This is layer 1 of a two-layer analysis: produce only the executive brief, factual raw extraction, and business interpretation. A separate layer 2 call extracts evidence objects, narrative, and the knowledge graph from the same email - do not attempt those here.",
      "Raw extraction is factual only. Copy deterministic links, images, attachments, sender, subject, and date exactly; do not interpret them.",
      "Business interpretation infers campaign purpose, funnel stage, personas, industries, buying committee, maturity, business goals, messaging, positioning, competitive narrative, and likely KPI. Every inference must have a 0–1 confidence and a concrete uncertainty note when confidence is below 0.75.",
      "The executive brief must answer what happened, why it matters, what is genuinely new, what to track, and what the email reveals about strategy. Never invent missing information; return null and uncertainty instead.",
      "Analyst notes/comments are contextual hints only and must never be represented as sender claims or quoted as competitive evidence.",
      "senderGuidance lists corrections and standing instructions the analyst already gave for this sender. Respect them and do not repeat a judgement the analyst has overruled; it is guidance, never a source of claims.",
    ].join(" "),
    ...buildEmailAnalysisPart1TaskOptions(),
    metadata: { email_id: emailId, instruction_version: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schema_version: EMAIL_ANALYSIS_SCHEMA_VERSION, prior_company_email_count: companyHistory.length, sender_guidance_count: senderGuidance.corrections.length + senderGuidance.instructions.length, layer: 1 },
  });
  const part1Parsed = part1Result.status === "completed" || part1Result.status === "completed_with_warnings" ? validateEmailAnalysisPart1(part1Result.output) : null;
  if (!part1Parsed) {
    const unresolvedReason = part1Result.status === "completed" || part1Result.status === "completed_with_warnings"
      ? "The AI output did not pass deterministic competitive-evidence validation (layer 1: extraction)."
      : part1Result.unresolvedReason ?? "Competitive analysis is not configured or could not complete.";
    const analysisId = await repository.insertAnalysis({ emailId, version, status: "unresolved", output: {}, confidence: 0, instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION, taskId: part1Result.taskId, feedbackToken: part1Result.feedbackToken ?? null, providerId: part1Result.selectedProviderId ?? null, modelId: part1Result.selectedModelId ?? null, policyVersion: part1Result.routing.policyVersion, unresolvedReason, supersedesId, generatedAt });
    return { status: "unresolved" as const, analysisId, version, unresolvedReason };
  }

  const part2TaskId = id();
  const part2Result = await router.execute<Record<string, unknown>, EmailAnalysisPart2Output>({
    taskId: part2TaskId, projectId: "pmm-os", moduleId: "email-intake", workflowId,
    workflowContext: { workflowId, parentTaskId: part1TaskId, stepName: "competitive-evidence-extraction-layer2", stepNumber: 2, totalExpectedSteps: 3, workflowCostLimitUsd: 0.35 },
    taskKind: "extraction",
    input: { currentEmail, analystNotes, analystComments, priorCompanyEmails, layer1Output: part1Parsed },
    instructions: [
      "This is layer 2 of a two-layer analysis of the same marketing email. Layer 1 (supplied as layer1Output) already produced the executive brief, raw extraction, and business interpretation - use it as context but do not repeat it.",
      "Create independent reusable evidence objects. Normalize recurring pain points and themes. Separate explicit claims from inferred positioning, current capabilities from roadmap hints, and educational content from product announcements.",
      "Every evidence object supportingQuote and sourceParagraph must be exact verbatim substrings of currentEmail.body. Every graph edge evidenceQuote must be null or an exact current-email quote.",
      "Use priorCompanyEmails only to determine whether the current message continues, reinforces, shifts, or introduces a narrative. List only supplied prior email IDs. Build an ordered timeline using those IDs and the literal ID current for this email. If none exist, use first_observation.",
      "Create graph nodes and edges across company, campaign, products, partners, themes, personas, industries, pain points, features, and market beliefs. Edge endpoints must reference node IDs in this output.",
      "Analyst notes/comments are contextual hints only and must never be represented as sender claims or quoted as competitive evidence.",
    ].join(" "),
    ...buildEmailAnalysisPart2TaskOptions(sources),
    metadata: { email_id: emailId, instruction_version: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schema_version: EMAIL_ANALYSIS_SCHEMA_VERSION, prior_company_email_count: companyHistory.length, layer: 2 },
  });
  const part2Parsed = part2Result.status === "completed" || part2Result.status === "completed_with_warnings" ? validateEmailAnalysisPart2(part2Result.output, sources) : null;
  if (!part2Parsed) {
    const unresolvedReason = part2Result.status === "completed" || part2Result.status === "completed_with_warnings"
      ? "The AI output did not pass deterministic competitive-evidence validation (layer 2: evidence and graph)."
      : part2Result.unresolvedReason ?? "Competitive analysis is not configured or could not complete.";
    const analysisId = await repository.insertAnalysis({ emailId, version, status: "unresolved", output: {}, confidence: 0, instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION, taskId: part2Result.taskId, feedbackToken: part2Result.feedbackToken ?? null, providerId: part2Result.selectedProviderId ?? null, modelId: part2Result.selectedModelId ?? null, policyVersion: part2Result.routing.policyVersion, unresolvedReason, supersedesId, generatedAt });
    return { status: "unresolved" as const, analysisId, version, unresolvedReason };
  }

  const parsed: EmailIntakeAnalysisOutput = { ...part1Parsed, ...part2Parsed };
  const segmentDrafts = await buildEmailSemanticSegments(sources.body, parsed);
  const semanticSegments = repository.persistAnalysisArtifacts
    ? await embedSegments({ router, emailId, workflowId, taskId: part2TaskId, segments: segmentDrafts })
    : [];
  const analysisId = await repository.insertAnalysis({ emailId, version, status: "completed", output: parsed as unknown as Record<string, unknown>, confidence: parsed.executiveBrief.confidence, instructionVersion: EMAIL_ANALYSIS_INSTRUCTION_VERSION, schemaVersion: EMAIL_ANALYSIS_SCHEMA_VERSION, taskId: part2Result.taskId, feedbackToken: part2Result.feedbackToken ?? null, providerId: part2Result.selectedProviderId ?? null, modelId: part2Result.selectedModelId ?? null, policyVersion: part2Result.routing.policyVersion, unresolvedReason: null, supersedesId, generatedAt });
  if (analysisId && repository.persistAnalysisArtifacts) {
    await repository.persistAnalysisArtifacts({ emailId, analysisId, output: parsed, semanticSegments });
  }
  return { status: "completed" as const, analysisId, version, output: parsed, semanticSegments };
}
