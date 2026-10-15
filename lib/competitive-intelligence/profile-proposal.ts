import type { AiReasoningRouter } from "../ai-routing/router";
import { CI_EVIDENCE_PROPOSAL_QUOTA_SCOPE } from "../ai-routing/quota-advisor";
import { getServerAiRouter } from "../ai-routing/service";
import type { D1CompetitiveIntelligenceRepository } from "./repository";
import {
  buildCompanyProfileEvidenceSpans,
  buildCompanyProfileScanOutputSchema,
  type CompanyProfileOutputValidationResult,
  validateCompanyProfileScanOutputDetailed,
} from "./profile-scan";
import {
  CI_MODULE_ID,
  CI_PROFILE_PROPOSAL_INSTRUCTION_VERSION,
  CI_PROFILE_PROPOSAL_SCHEMA_VERSION,
  type CiProfileProposalRun,
  CiValidationError,
} from "./types";
import { boundedText, companyProfile } from "./validation";

export async function runEvidenceProfileProposal(
  evidenceId: string,
  input: Record<string, unknown>,
  dependencies: {
    repository: D1CompetitiveIntelligenceRepository;
    operationId: string;
    router?: AiReasoningRouter;
    now: () => Date;
    id: () => string;
  },
) {
  const { repository, operationId, now, id } = dependencies;
  const evidence = await repository.getEvidence(evidenceId);
  if (!evidence || evidence.archivedAt) {
    throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
  }
  const company = await repository.getCompany(evidence.companyId);
  if (!company) {
    throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  }
  if (company.status !== "active") {
    throw new CiValidationError(
      "Restore the archived company before proposing profile changes.",
      "ARCHIVED_COMPANY_READ_ONLY",
      409,
    );
  }
  const annotationId =
    boundedText(input.annotationId, "Annotation", { max: 100 }) || null;
  const annotation = annotationId
    ? await repository.getAnnotationForEvidence(annotationId, evidenceId)
    : null;
  if (annotationId && !annotation) {
    throw new CiValidationError(
      "The selected annotation does not belong to this evidence.",
      "INVALID_PROPOSAL_ANNOTATION",
    );
  }
  const userContext =
    boundedText(input.context, "Proposal context", { max: 2_000 }) || null;
  const createdAt = now().toISOString();
  const proposalId = id();
  const proposal: CiProfileProposalRun = {
    id: proposalId,
    operationId,
    companyId: company.id,
    evidenceId,
    annotationId,
    userContext,
    companyUpdatedAt: company.updatedAt,
    version: await repository.nextProfileProposalVersion(evidenceId),
    status: "running",
    taskId: null,
    feedbackToken: null,
    providerId: null,
    modelId: null,
    policyVersion: null,
    instructionVersion: CI_PROFILE_PROPOSAL_INSTRUCTION_VERSION,
    schemaVersion: CI_PROFILE_PROPOSAL_SCHEMA_VERSION,
    safeErrorCode: null,
    unresolvedReason: null,
    reviewOutcome: null,
    createdAt,
    completedAt: null,
    suggestions: [],
  };
  await repository.createProfileProposalRun(proposal);
  await repository.updateOperation(operationId, {
    proposalId,
    companyId: company.id,
    evidenceId,
    state: "running",
    stage: "profile_proposal_analysis",
    completedUnits: 1,
    totalUnits: 3,
    message: "Analyzing the selected evidence for supported profile changes.",
    startedAt: createdAt,
    heartbeatAt: createdAt,
    resultRoute: `/competitive-intelligence/evidence/${evidenceId}`,
  });

  const taskId = id();
  const workflowId = `ci-evidence-profile-proposal-${proposalId}`;
  const sourceUrl = evidence.canonicalUrl ?? evidence.originalUrl;
  const currentProfile = companyProfile(company);
  const taskEvidence = sourceUrl
    ? [{
        id: evidence.id,
        canonicalUrl: sourceUrl,
        title: evidence.title,
        normalizedContent: evidence.normalizedContent,
      }]
    : [];
  const outputSchema = buildCompanyProfileScanOutputSchema(taskEvidence);
  const taskEvidenceSpans = buildCompanyProfileEvidenceSpans(taskEvidence);
  let routerValidationFailure:
    | Extract<CompanyProfileOutputValidationResult, { passed: false }>
    | undefined;
  let result;
  try {
    result = await (dependencies.router ?? getServerAiRouter()).execute({
      taskId,
      projectId: "pmm-os",
      moduleId: CI_MODULE_ID,
      frameworkId: CI_EVIDENCE_PROPOSAL_QUOTA_SCOPE,
      workflowId,
      workflowContext: {
        workflowId,
        stepName: "evidence-profile-proposal",
        stepNumber: 1,
        totalExpectedSteps: 1,
        workflowCostLimitUsd: 0.2,
      },
      taskKind: "extraction",
      input: {
        currentProfile,
        evidence: {
          evidenceId: evidence.id,
          sourceUrl: evidence.canonicalUrl ?? evidence.originalUrl,
          title: evidence.title,
          spans: taskEvidenceSpans.map(({ evidenceSpanId, text }) => ({
            evidenceSpanId,
            text,
          })),
        },
        userContext: userContext
          ? {
              value: userContext,
              role: "attention_guidance_not_evidence",
            }
          : null,
        selectedAnnotation: annotation
          ? {
              id: annotation.id,
              value: annotation.body,
              role: "attention_guidance_not_evidence",
            }
          : null,
        validatedFields: company.validatedFields,
      },
      instructions: [
        "Suggest only changes supported by the exact selected evidence.",
        "User context and annotations guide attention but are not proof.",
        "Allowed fieldName values are name, websiteUrl, legalEntities, productUrls, socialUrls, and notes.",
        "Observed offices or locations may support Context notes; propose a legal entity only when the exact legal name is stated.",
        "Every suggestion must cite the selected evidence ID, an evidenceSpanId exactly as supplied, source URL, claim, concise rationale, and confidence.",
        "Do not return excerpt text. The application resolves evidenceSpanId to preserved verbatim text.",
        "Confidence must use the 0-to-100 scale, where 100 is highest confidence; never use a 0-to-1 scale.",
        "A field listed in validatedFields was already confirmed by a user. Only suggest a replace for such a field when the evidence reveals a factual correction or a direct contradiction of the current value, and set isCorrection to true and explain the contradiction in the rationale; otherwise omit that field entirely. Always set isCorrection to false for every other suggestion.",
        "Return an empty suggestions array when the evidence does not support a profile change.",
        "Never provide chain-of-thought.",
      ].join(" "),
      outputFormat: "structured",
      outputSchema,
      qualityTier: "standard",
      latencyPreference: "background",
      dataSensitivity: "public",
      requiresJsonSchema: true,
      maxCostUsd: 0.2,
      maxLatencyMs: 30_000,
      validation: {
        schema: outputSchema,
        requiredFields: ["suggestions"],
        requireNonEmpty: true,
        customValidator: (output) => {
          const validation = validateCompanyProfileScanOutputDetailed(
            output,
            currentProfile,
            taskEvidence,
            proposalId,
            company.id,
            () => "validation-only",
            now().toISOString(),
            { proposalRunId: proposalId, validatedFields: company.validatedFields },
          );
          if (!validation.passed) {
            routerValidationFailure = validation;
            return {
              passed: false,
              message:
                `${validation.code} at ${validation.path}: ${validation.message}`,
            };
          }
          return { passed: true };
        },
      },
      metadata: {
        company_id: company.id,
        evidence_id: evidence.id,
        proposal_id: proposalId,
        instruction_version: CI_PROFILE_PROPOSAL_INSTRUCTION_VERSION,
        schema_version: CI_PROFILE_PROPOSAL_SCHEMA_VERSION,
      },
    });
  } catch {
    const completedAt = now().toISOString();
    await repository.updateProfileProposalRun(proposalId, {
      status: "unresolved",
      taskId,
      safeErrorCode: "PROFILE_PROPOSAL_ROUTING_FAILED",
      unresolvedReason: "The AI Reasoning Router could not complete the proposal.",
      completedAt,
    });
    await repository.updateOperation(operationId, {
      state: "unresolved",
      stage: "profile_proposal_analysis",
      message: "Evidence remains safe, but profile proposal analysis did not complete.",
      safeErrorCode: "PROFILE_PROPOSAL_ROUTING_FAILED",
      retryable: true,
      completedAt,
      heartbeatAt: completedAt,
    });
    return { proposalId, operationId, status: "unresolved" as const };
  }

  const parsedValidation =
    sourceUrl && (result.status === "completed" || result.status === "completed_with_warnings")
      ? validateCompanyProfileScanOutputDetailed(
          result.output,
          currentProfile,
          taskEvidence,
          proposalId,
          company.id,
          id,
          now().toISOString(),
          { proposalRunId: proposalId, validatedFields: company.validatedFields },
        )
      : null;
  if (!parsedValidation?.passed) {
    const completedAt = now().toISOString();
    const validationFailure =
      parsedValidation && !parsedValidation.passed
        ? parsedValidation
        : routerValidationFailure;
    const validationMessage = validationFailure
      ? `${validationFailure.message} (${validationFailure.code} at ${validationFailure.path})`
      : null;
    const safeErrorCode =
      validationFailure
        ? "OUTPUT_PROFILE_VALIDATION_FAILED"
        : result.failureCode ??
          (result.status === "completed" || result.status === "completed_with_warnings"
            ? "OUTPUT_PROFILE_VALIDATION_FAILED"
            : "PROFILE_PROPOSAL_UNRESOLVED");
    await repository.updateProfileProposalRun(proposalId, {
      status: "unresolved",
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      policyVersion: result.routing.policyVersion,
      safeErrorCode,
      unresolvedReason:
        validationMessage ??
        result.unresolvedReason ??
        "The proposal did not pass deterministic evidence validation.",
      completedAt,
    });
    await repository.updateOperation(operationId, {
      state: "unresolved",
      stage: "profile_proposal_validation",
      completedUnits: 2,
      message:
        validationMessage ??
        "Evidence remains safe, but no acceptable profile proposal was produced.",
      safeErrorCode,
      retryable: true,
      attemptCount: result.attempts.length,
      completedAt,
      heartbeatAt: completedAt,
    });
    return { proposalId, operationId, status: "unresolved" as const };
  }
  const parsed = parsedValidation.suggestions;

  await repository.insertCompanyFieldSuggestions(parsed);
  const completedAt = now().toISOString();
  if (!parsed.length) {
    await repository.updateProfileProposalRun(proposalId, {
      status: "completed",
      taskId: result.taskId,
      feedbackToken: result.feedbackToken ?? null,
      providerId: result.selectedProviderId ?? null,
      modelId: result.selectedModelId ?? null,
      policyVersion: result.routing.policyVersion,
      completedAt,
    });
    await repository.markEvidenceReviewed({
      evidenceId,
      reviewedAt: completedAt,
      reviewedBy: "user",
      latestProposalId: proposalId,
    });
    await repository.updateOperation(operationId, {
      state: "succeeded",
      stage: "completed",
      completedUnits: 3,
      message: "The evidence was reviewed; no supported profile changes were found.",
      attemptCount: result.attempts.length,
      completedAt,
      heartbeatAt: completedAt,
    });
    return {
      proposalId,
      operationId,
      status: "completed" as const,
      suggestionCount: 0,
    };
  }

  await repository.updateProfileProposalRun(proposalId, {
    status: "pending_review",
    taskId: result.taskId,
    feedbackToken: result.feedbackToken ?? null,
    providerId: result.selectedProviderId ?? null,
    modelId: result.selectedModelId ?? null,
    policyVersion: result.routing.policyVersion,
  });
  await repository.updateOperation(operationId, {
    state: "awaiting_review",
    stage: "profile_proposal_review",
    completedUnits: 2,
    totalUnits: 3,
    message: `${parsed.length} evidence-backed profile suggestion${parsed.length === 1 ? "" : "s"} await review.`,
    attemptCount: result.attempts.length,
    heartbeatAt: completedAt,
    resultRoute: `/competitive-intelligence/companies/${company.id}?proposal=${proposalId}#profile-review`,
  });
  return {
    proposalId,
    operationId,
    status: "pending_review" as const,
    suggestionCount: parsed.length,
  };
}
