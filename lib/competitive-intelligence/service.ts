import { perWorkspace } from "../workspace/server";
import { ANSWER_ENTITY_TYPE, questionCompanyId } from "./assistant-questions";
import { selectBackfillEntries } from "./backfill";
import { comparableUrl, selectListingItems } from "./listing-crawl";
import { diffPageLists } from "./page-list-diff";
import { PAGE_TYPES, isListingType } from "./page-type";
import { parseFeed, type FeedEntry } from "./feed-adapter";
import { detectFeedLinks } from "./source-discovery";
import { isAutoFiled } from "./auto-filing";
import { isIdentityHeld, sourceIdentityMismatch } from "./source-identity";
import { looksLikeErrorPage } from "./capture-quality";
import type { ArchiveAction, ArchiveEntity } from "./archive";
import { isScanCadence, isScanDue } from "../regulator-schedule";
import { classifyEvidenceText, normalizeEvidenceText, sha256 } from "./content";
import { effectiveGrade, formatGrade, parseGrade } from "./grades";
import { recordDecision } from "./feedback";
import { recordEvidenceStage } from "./stage-classification";
import { CI_STAGE_POLICY_VERSION, isBuyingStageSlug } from "./stage-prior";
import { acquireLinkedInSnippets, isLinkedInCompanyUrl } from "./linkedin-snippets";
import {
  BLOCKED_ISSUE_COPY,
  BLOCKED_RETRY_MS,
  ROUTE_EVIDENCE_NOTES,
  describeBlockedAttempts,
  isBlockedFailure,
  nextDirectRetryAt,
  orderedRoutes,
  runFallbackLadder,
  shouldTryDirect,
} from "./blocked-routes";
import { BlockedAfterFallbackError, acquireFeedRoute, acquireSnippetRoute } from "./blocked-route-acquire";
import {
  acquirePublicDocument,
  type AcquiredDocument,
  type FetchLike,
  SourceAcquisitionError,
} from "./collection";
import {
  getCiRepository,
  type D1CompetitiveIntelligenceRepository,
  type EvidenceInsert,
} from "./repository";
import { processEvidence } from "./analysis";
import {
  analyzeCompanyProfileEvidence,
  classifyDiscoverySource,
  resolveCompanyKnowledgeReview,
  resolveCompanyProfileReview,
  runCompanyProfileScan,
} from "./profile-scan";
import { runEvidenceProfileProposal } from "./profile-proposal";
import type { AiReasoningRouter } from "../ai-routing/router";
import { getServerAiRouter } from "../ai-routing/service";
import {
  CI_PIPELINE_VERSION,
  CI_PROFILE_SCAN_INSTRUCTION_VERSION,
  CI_PROFILE_SCAN_SCHEMA_VERSION,
  CI_PROFILE_SCAN_VERSION,
  CI_SOURCE_MONITORING_STATES,
  CI_TAXONOMY,
  type CiCompany,
  type CiDataSource,
  type CiOrganisationRelationship,
  type CiOrganisationUpdateSource,
  type CiCompanyProfileScan,
  type CiOperation,
  type CiProfileScanTrigger,
  type CiSource,
  CiValidationError,
} from "./types";
import {
  boundedText,
  companyProfile,
  hasCompanyProfileInput,
  isReviewedCompanyVersionCurrent,
  isTruthyFlag,
  nextUpdatedAt,
  normalizeCompanyProfile,
  normalizePublicUrl,
  prepareCompanyProfileUpdate,
  slugifyCompany,
} from "./validation";
import {
  chooseLogoUpdate,
  inspectOfficialWebsite,
  recognizedOrganisationDefaults,
  validateManualLogoUrl,
} from "./recognition";
import {
  assessBriefReadiness,
  buildInsufficientBrief,
} from "./brief-readiness";
import { redactEmailIntelligenceText } from "./email-intelligence-evidence";
import { mirrorToProfileUrls, normalizeDataSources } from "./data-sources";
import { parseAsset } from "../file-asset-keys";

function isRetryableProfileScanFailure(code: string | null | undefined) {
  return code !== "PROVIDER_REQUEST_REJECTED" &&
    code !== "OUTPUT_PROFILE_VALIDATION_FAILED" &&
    code !== "AUTHENTICATION_REQUIRED" &&
    code !== "PROVIDER_AUTH_ERROR";
}

function parseLabels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const labels = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().replace(/\s+/g, " "))
    .filter((item) => item.length > 0 && item.length <= 40);
  return [...new Set(labels)].slice(0, 12);
}

// Provenance of an uploaded file: bounded and typed so metadata_json stays small and safe.
function parseFileMeta(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const type = raw.type === "pdf" || raw.type === "eml" || raw.type === "pptx" || raw.type === "md" ? raw.type : null;
  const name = boundedText(raw.name, "File name", { max: 300 });
  if (!type || !name) return null;
  const pages = Number(raw.pages);
  return {
    name,
    type,
    pages: Number.isFinite(pages) ? Math.min(10_000, Math.max(1, Math.round(pages))) : 1,
    sender: boundedText(raw.sender, "Sender", { max: 320 }) || null,
    sourceHtml: typeof raw.sourceHtml === "string" && raw.sourceHtml ? raw.sourceHtml.slice(0, 150_000) : null,
    asset: parseAsset(raw.asset),
    ...(typeof raw.textReady === "boolean" ? { textReady: raw.textReady } : {}),
  };
}

function safeHost(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** New pages read per scan; the rest wait for the next change or a manual run. */
const NEW_PAGES_PER_SCAN = 5;
const NEW_PAGE_IMPORT_ROUTE = "/competitive-intelligence/evidence#capture";

export type SourceScanOutcome = {
  status: "not_started" | "running" | "stale" | "failed" | "blocked" | "unchanged" | "captured";
  operationId: string | null; evidenceId: string | null; message: string; code?: string;
};

export type BackfillOutcome = {
  status: "not_started" | "running" | "stale" | "failed" | "succeeded" | "partial";
  operationId: string | null; captured: number; failed: number; message: string;
};

export class CompetitiveIntelligenceService {
  private readonly repository: D1CompetitiveIntelligenceRepository;
  private readonly fetcher?: FetchLike;
  private readonly now: () => Date;
  private readonly id: () => string;
  private readonly router?: AiReasoningRouter;

  constructor(options: {
    repository?: D1CompetitiveIntelligenceRepository;
    fetcher?: FetchLike;
    now?: () => Date;
    id?: () => string;
    router?: AiReasoningRouter;
  } = {}) {
    this.repository = options.repository ?? getCiRepository();
    this.fetcher = options.fetcher;
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? (() => crypto.randomUUID());
    this.router = options.router;
  }

  private async beginOperation(input: {
    id?: string;
    operationType: string;
    companyId?: string | null;
    sourceId?: string | null;
    evidenceId?: string | null;
    retryOfId?: string | null;
    correlationKey?: string | null;
    stage: string;
    message: string;
    resultRoute?: string | null;
    initiator?: string;
  }) {
    const createdAt = this.now().toISOString();
    return this.repository.createOperation({
      id: input.id ?? this.id(),
      operationType: input.operationType,
      parentOperationId: null,
      correlationKey: input.correlationKey ?? null,
      retryOfId: input.retryOfId ?? null,
      companyId: input.companyId ?? null,
      sourceId: input.sourceId ?? null,
      evidenceId: input.evidenceId ?? null,
      scanId: null,
      analysisId: null,
      proposalId: null,
      briefId: null,
      state: "queued",
      stage: input.stage,
      completedUnits: 0,
      totalUnits: null,
      message: input.message,
      safeErrorCode: null,
      retryable: false,
      attemptCount: 0,
      initiator: input.initiator ?? "user",
      createdAt,
      startedAt: null,
      heartbeatAt: createdAt,
      completedAt: null,
      resultRoute: input.resultRoute ?? null,
      resolvedByOperationId: null,
    } satisfies Omit<CiOperation, "companyName">);
  }

  private async failOperation(
    operationId: string,
    error: unknown,
    fallbackCode: string,
    message: string,
  ) {
    const completedAt = this.now().toISOString();
    const safeErrorCode =
      error instanceof CiValidationError ? error.code : fallbackCode;
    await this.repository.updateOperation(operationId, {
      state: safeErrorCode === "ROBOTS_BLOCKED" ? "blocked" : "failed",
      stage: "failed",
      message,
      safeErrorCode,
      retryable:
        safeErrorCode !== "ROBOTS_BLOCKED" &&
        safeErrorCode !== "AUTHENTICATION_REQUIRED",
      completedAt,
      heartbeatAt: completedAt,
    });
  }

  private async resolveRecoveredIssues(
    operationId: string,
    scope: {
      issueTypes?: string[];
      companyId?: string;
      sourceId?: string;
      evidenceId?: string;
    },
    chosenAction: string,
    summary: string,
  ) {
    const issueIds = await this.repository.findOpenOperationalIssueIds(scope);
    for (const issueId of issueIds) {
      await this.repository.resolveOperationalIssue({
        issueId,
        signalId: this.id(),
        operationId,
        replacementOperationId: operationId,
        chosenAction,
        outcome: "resolved",
        userReason: summary,
        pipelineVersion: CI_PIPELINE_VERSION,
        createdAt: this.now().toISOString(),
        terminal: true,
      });
    }
  }

  async createCompany(input: Record<string, unknown>) {
    const profile = normalizeCompanyProfile(input);
    const now = this.now().toISOString();
    let recognisedDefaults: ReturnType<typeof recognizedOrganisationDefaults>;
    try {
      recognisedDefaults = recognizedOrganisationDefaults(
        { ...input, websiteUrl: profile.websiteUrl },
        now,
      );
    } catch (error) {
      throw new CiValidationError(
        error instanceof Error ? error.message : "Confirm the organisation before saving.",
        error instanceof Error && /category/i.test(error.message)
          ? "INVALID_ORGANISATION_CATEGORY"
          : "ORGANISATION_RECOGNITION_REQUIRED",
      );
    }
    const duplicate = await this.repository.findCompanyDuplicate({
      name: profile.name,
      slug: slugifyCompany(profile.name),
      websiteUrl: profile.websiteUrl,
    });
    if (duplicate) {
      throw new CiValidationError(
        `${duplicate.name} is already in the portfolio.`,
        "COMPANY_ALREADY_EXISTS",
        409,
        { existing: { id: duplicate.id, name: duplicate.name, status: duplicate.status } },
      );
    }
    const relationships = Array.isArray(input.relationships)
      ? input.relationships.slice(0, 40).flatMap((value): CiOrganisationRelationship[] => {
          if (!value || typeof value !== "object") return [];
          const item = value as Record<string, unknown>;
          const name = boundedText(item.name, "Related organisation", { max: 160 });
          const sourceUrl = boundedText(item.sourceUrl, "Relationship source", { max: 2_000 });
          if (!name || !sourceUrl) return [];
          return [{
            name,
            relationshipType: boundedText(item.relationshipType, "Relationship type", { max: 80 }) || "related_body",
            officialUrl: boundedText(item.officialUrl, "Related organisation URL", { max: 2_000 })
              ? normalizePublicUrl(String(item.officialUrl))
              : null,
            sourceUrl: normalizePublicUrl(sourceUrl),
            checkedAt: now,
            verificationState: item.verificationState === "verified" ? "verified" : "needs_review",
            confidence: Number.isFinite(Number(item.confidence))
              ? Math.max(0, Math.min(100, Math.round(Number(item.confidence))))
              : null,
          }];
        })
      : [];
    const updateSources = Array.isArray(input.updateSources)
      ? input.updateSources.slice(0, 40).flatMap((value): CiOrganisationUpdateSource[] => {
          if (!value || typeof value !== "object") return [];
          const item = value as Record<string, unknown>;
          const url = boundedText(item.url, "Update source URL", { max: 2_000 });
          if (!url) return [];
          return [{
            label: boundedText(item.label, "Update source label", { max: 120 }) || "Official updates",
            sourceType: boundedText(item.sourceType, "Update source type", { max: 80 }) || "official_updates",
            url: normalizePublicUrl(url),
            checkedAt: now,
          }];
        })
      : [];
    const company: CiCompany = {
      id: this.id(),
      ...profile,
      slug: slugifyCompany(profile.name),
      aliases: [],
      ownedDomains: [],
      status: "active",
      ...recognisedDefaults,
      organisationType: boundedText(input.organisationType, "Organisation type", { max: 160 }) || null,
      relationships,
      updateSources,
      dataSources: [],
      validatedFields: [],
      isSelf: false,
      createdAt: now,
      updatedAt: now,
    };
    const created = await this.repository.createCompany(company);
    // Onboarding Confirm: the person explicitly said "this is my company". Self is a
    // competitor-category mark and only one company can carry it.
    if (isTruthyFlag(input.isSelf) && created.category === "competitor") {
      await this.repository.setSelfCompany(created.id);
      return { ...created, isSelf: true };
    }
    return created;
  }

  async archiveCompany(companyId: string, archive = true) {
    if (!await this.repository.getCompany(companyId)) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    await this.repository.updateCompanyStatus(
      companyId,
      archive ? "archived" : "active",
      this.now().toISOString(),
    );
  }

  /** Archive, restore or permanently delete: the same three actions for every entity. */
  async applyArchiveAction(entity: ArchiveEntity, id: string, action: ArchiveAction, extra: { text?: string } = {}) {
    const now = this.now().toISOString();
    if (action === "delete") return this.repository.deleteArchivedEntity(entity, id, now);
    if (entity === "company") return this.archiveCompany(id, action === "archive");
    if (entity === "evidence" && !await this.repository.getEvidence(id)) {
      throw new CiValidationError("The evidence item could not be found.", "EVIDENCE_NOT_FOUND", 404);
    }
    return action === "archive"
      ? this.repository.archiveEntity(entity, id, now, extra)
      : this.repository.restoreEntity(entity, id, now);
  }

  async updateCompany(companyId: string, input: Record<string, unknown>) {
    const profileEdit = hasCompanyProfileInput(input);
    const hasStatus = Object.hasOwn(input, "status");
    if (profileEdit && hasStatus) {
      throw new CiValidationError(
        "Update the company profile and archive state separately.",
        "MIXED_COMPANY_UPDATE",
      );
    }
    if (!profileEdit) {
      if (input.status !== "active" && input.status !== "archived") {
        throw new CiValidationError(
          "Company status must be active or archived.",
          "INVALID_COMPANY_STATUS",
        );
      }
      await this.archiveCompany(companyId, input.status === "archived");
      return { updated: true };
    }
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    const {
      expectedUpdatedAt,
      before,
      after,
      updatedAt,
    } = prepareCompanyProfileUpdate(company, input, this.now());
    await this.repository.updateCompanyProfile({
      companyId,
      expectedUpdatedAt,
      updatedAt,
      slug: slugifyCompany(after.name),
      before,
      after,
      revisionId: this.id(),
      source: "manual",
      scanId: null,
    });
    return { updated: true, company: { ...company, ...after, updatedAt } };
  }

  /** Typed data sources (chips). The profile's URL lists are kept in step so scans collect from them. */
  async updateCompanyDataSources(companyId: string, input: Record<string, unknown>) {
    const company = await this.repository.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    if (company.status !== "active") {
      throw new CiValidationError("Restore the company before editing its data sources.", "ARCHIVED_COMPANY_READ_ONLY", 409);
    }
    const dataSources = normalizeDataSources(input.dataSources);
    await this.repository.updateCompanyDataSources(companyId, { dataSources, ...mirrorToProfileUrls(dataSources, company.websiteUrl) });
    if (company.category === "industry_governance") await this.syncMonitoredSources(company, dataSources);
    return { updated: true, dataSources };
  }

  /**
   * A regulator's website data sources are what the scheduled scan collects, so each one becomes
   * a monitored source (official), and a removed one stops being collected. History is kept.
   */
  private async syncMonitoredSources(company: CiCompany, next: CiDataSource[]) {
    const collectable = (sources: CiDataSource[]) => new Set(sources.filter((source) => source.type === "website" || source.type === "other").map((source) => source.url));
    const wanted = collectable(next);
    const previous = collectable(company.dataSources);
    const existing = new Map((await this.repository.listSources(company.id)).map((source) => [source.canonicalUrl, source]));
    const now = this.now().toISOString();
    for (const url of wanted) {
      const known = existing.get(url);
      if (known) {
        if (!known.enabled) await this.repository.setSourceEnabledByUrl(company.id, url, true, now);
        continue;
      }
      const parsed = new URL(url);
      await this.createSource(company.id, {
        url,
        label: `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`,
        sourceType: "website",
        isOfficialSource: true,
        cadenceHours: 24,
      }).catch(() => undefined);
    }
    for (const url of previous) {
      if (!wanted.has(url) && existing.get(url)?.enabled) await this.repository.setSourceEnabledByUrl(company.id, url, false, now);
    }
  }

  async scanCompanyProfile(
    companyId: string,
    trigger: CiProfileScanTrigger,
    input: Record<string, unknown> = {},
  ) {
    if (trigger !== "initial" && trigger !== "manual" && trigger !== "bulk") {
      throw new CiValidationError(
        "Profile scan trigger must be initial, manual, or bulk.",
        "INVALID_PROFILE_SCAN_TRIGGER",
      );
    }
    const rawTopics = Array.isArray(input.topics)
      ? input.topics
      : typeof input.topics === "string"
        ? input.topics.split(/[\n,]/)
        : [];
    const researchTopics = [...new Set(rawTopics.map((topic) =>
      boundedText(topic, "Research topic", { max: 80 })
    ).filter(Boolean))].slice(0, 6);
    const seedUrls = (Array.isArray(input.seedUrls) ? input.seedUrls : []).slice(0, 8).flatMap((value) => {
      try {
        return typeof value === "string" ? [normalizePublicUrl(value)] : [];
      } catch {
        return [];
      }
    });
    const operation = await this.beginOperation({
      operationType: "company_profile_scan",
      companyId,
      correlationKey:
        trigger === "initial" ? `company-profile-initial:${companyId}` : null,
      stage: "queued",
      message: "Company discovery is queued in this request.",
      resultRoute: `/competitive-intelligence/companies/${companyId}`,
    });
    await this.repository.updateCompanyScanState(companyId, "scanning");
    try {
      const companyForLogo = await this.repository.getCompany(companyId);
      if (
        companyForLogo?.websiteUrl &&
        companyForLogo.logoSource !== "manual"
      ) {
        try {
          const identity = await inspectOfficialWebsite(
            companyForLogo.websiteUrl,
            this.fetcher as typeof fetch | undefined,
          );
          const logoUpdate = chooseLogoUpdate({
            currentUrl: companyForLogo.logoUrl,
            currentSource: companyForLogo.logoSource,
            nextUrl: identity.logoUrl,
            nextSource: "automatic",
          });
          if (logoUpdate.changed && logoUpdate.logoUrl) {
            await this.repository.updateCompanyLogo({
              id: companyId,
              logoUrl: logoUpdate.logoUrl,
              logoSource: logoUpdate.logoSource,
              logoUpdatedAt: this.now().toISOString(),
            });
          }
        } catch {
          // Logo discovery is best-effort and must never block a monitoring scan.
        }
      }
      const result = await runCompanyProfileScan(companyId, trigger, {
        repository: this.repository,
        fetcher: this.fetcher,
        router: this.router,
        now: this.now,
        id: this.id,
        ...(researchTopics.length ? { researchTopics } : {}),
        ...(seedUrls.length ? { seedUrls } : {}),
        onProgress: async (progress) => {
          await this.repository.updateOperation(operation.id, {
            state: "running",
            stage: progress.stage,
            completedUnits: progress.completedUnits,
            totalUnits: progress.totalUnits ?? null,
            message: progress.message,
            scanId: progress.scanId ?? null,
            startedAt: operation.startedAt ?? this.now().toISOString(),
            heartbeatAt: this.now().toISOString(),
          });
        },
      });
      if ("scan" in result && result.scan) {
        const completedAt = this.now().toISOString();
        await this.repository.updateOperation(operation.id, {
          scanId: result.scan.id,
          state:
            result.scan.status === "pending_review"
              ? "awaiting_review"
              : result.scan.status === "completed"
                ? "succeeded"
                : result.scan.status === "unresolved"
                  ? "unresolved"
                  : "failed",
          stage: result.scan.status,
          message: result.idempotent
            ? "The existing initial scan remains the authoritative operation."
            : `Company profile scan ${result.scan.status.replaceAll("_", " ")}.`,
          safeErrorCode: result.scan.safeErrorCode,
          retryable:
            (result.scan.status === "unresolved" || result.scan.status === "failed") &&
            isRetryableProfileScanFailure(result.scan.safeErrorCode),
          completedAt:
            result.scan.status === "pending_review" ? null : completedAt,
          heartbeatAt: completedAt,
          resultRoute:
            result.scan.status === "pending_review"
              ? `/competitive-intelligence/companies/${companyId}?scan=${result.scan.id}#profile-scan-review`
              : `/competitive-intelligence/companies/${companyId}`,
        });
        if (
          result.scan.status === "pending_review" ||
          result.scan.status === "completed"
        ) {
          await this.resolveRecoveredIssues(
            operation.id,
            { issueTypes: ["scan", "profile_extraction"], companyId },
            "company_profile_scan_retry",
            "A linked profile scan reached review or completed successfully.",
          );
        }
        const scanState = result.scan.status === "failed" || result.scan.status === "unresolved"
          ? "failed"
          : result.scan.status === "collecting" || result.scan.status === "analyzing"
            ? "scanning"
            : "active";
        await this.repository.updateCompanyScanState(companyId, scanState);
        return {
          ...result,
          status: result.scan.status,
          code: result.scan.safeErrorCode ?? undefined,
          error:
            result.scan.status === "failed" ||
            result.scan.status === "unresolved"
              ? result.scan.unresolvedReason ??
                "The company scan did not complete."
              : undefined,
          operationId: operation.id,
        };
      }
      const scan = await this.repository.getCompanyProfileScan(companyId, result.scanId);
      const validationFailure =
        "validationFailure" in result ? result.validationFailure : undefined;
      const completedAt = this.now().toISOString();
      const operationState =
        result.status === "pending_review"
          ? "awaiting_review"
          : result.status === "completed"
            ? "succeeded"
            : result.status === "unresolved"
              ? "unresolved"
              : scan?.safeErrorCode === "ROBOTS_BLOCKED"
                ? "blocked"
                : scan?.evidence.some((item) => item.evidenceId)
                  ? "partially_succeeded"
                  : "failed";
      await this.repository.updateOperation(operation.id, {
        scanId: result.scanId,
        state: operationState,
        stage: result.status,
        completedUnits:
          result.status === "pending_review" || result.status === "completed" ? 6 : 3,
        totalUnits: 6,
        message:
          operationState === "blocked"
            ? "The site policy blocked collection; PMM OS did not bypass it."
            : operationState === "partially_succeeded"
              ? "Collected evidence remains safe; a later scan step needs recovery."
              : result.status === "unresolved"
                ? scan?.unresolvedReason ??
                  "Evidence remains safe, but analysis did not produce an acceptable result."
                : result.status === "pending_review"
                  ? "Profile and knowledge suggestions await a user decision."
                  : "Company discovery completed.",
        safeErrorCode: scan?.safeErrorCode ?? null,
        retryable:
          (operationState === "unresolved" ||
            operationState === "partially_succeeded" ||
            operationState === "failed") &&
          isRetryableProfileScanFailure(scan?.safeErrorCode),
        attemptCount: "attemptCount" in result ? result.attemptCount : 0,
        completedAt: operationState === "awaiting_review" ? null : completedAt,
        heartbeatAt: completedAt,
        resultRoute:
          operationState === "awaiting_review"
            ? `/competitive-intelligence/companies/${companyId}?scan=${result.scanId}#profile-scan-review`
            : `/competitive-intelligence/companies/${companyId}`,
      });
      if (operationState === "awaiting_review" || operationState === "succeeded") {
        await this.resolveRecoveredIssues(
          operation.id,
          { issueTypes: ["scan", "profile_extraction"], companyId },
          "company_profile_scan_retry",
          "A linked profile scan reached review or completed successfully.",
        );
      }
      if (
        scan &&
        (operationState === "blocked" ||
          operationState === "partially_succeeded" ||
          operationState === "failed" ||
          operationState === "unresolved")
      ) {
        const issueType =
          operationState === "unresolved" ? "profile_extraction" : "scan";
        const safeErrorCode = scan.safeErrorCode ?? "PROFILE_SCAN_FAILED";
        await this.repository.recordOperationalIssue({
          id: this.id(),
          eventId: this.id(),
          fingerprint: `${issueType}|${scan.companyId}|${safeErrorCode}|${operationState === "unresolved" ? "analysis" : "collection"}`,
          issueType,
          companyId: scan.companyId,
          scanId: scan.id,
          evidenceId: scan.evidence.find((item) => item.evidenceId)?.evidenceId ?? null,
          stage: operationState === "unresolved" ? "profile_analysis" : "profile_collection",
          safeErrorCode,
          preservedWork: scan.evidence.some((item) => item.evidenceId)
            ? `${scan.evidence.filter((item) => item.evidenceId).length} immutable evidence record(s) remain available.`
            : "Configuration and the complete attempt history remain available.",
          failedWork:
            operationState === "blocked"
              ? "The live page could not be collected under its access policy."
              : operationState === "unresolved"
                ? "Profile extraction did not produce an acceptable result."
                : "A later persistence or collection stage did not complete.",
          retryability:
            safeErrorCode === "ROBOTS_BLOCKED"
              ? "Do not retry automatically. Recheck only after an explicit user action."
              : scan.evidence.some((item) => item.evidenceId)
                ? "Safe to retry from collected evidence without refetching."
                : "Retry is safe after reviewing the failure details.",
          primaryAction:
            safeErrorCode === "ROBOTS_BLOCKED"
              ? "Use archived snapshot"
              : safeErrorCode === "PROFILE_EVIDENCE_PERSISTENCE_FAILED"
                ? "Retry from collected evidence"
                : "Retry analysis",
          primaryActionRoute:
            `/competitive-intelligence/issues?category=${issueType === "scan" ? "scan" : "analysis"}&code=${encodeURIComponent(safeErrorCode)}`,
          alternativeActions:
            safeErrorCode === "ROBOTS_BLOCKED"
              ? [
                  { label: "Add an allowed source", route: `/competitive-intelligence/companies/${companyId}` },
                  { label: "Submit public text", route: "/competitive-intelligence/evidence#capture" },
                  { label: "Disable source", action: "disable_source" },
                ]
              : [{ label: "Inspect company history", route: `/competitive-intelligence/companies/${companyId}` }],
          operationId: operation.id,
          canonicalUrl: scan.evidence.find((item) => item.errorCode)?.canonicalUrl ?? null,
          safeDetails: {
            scan_id: scan.id,
            operation_state: operationState,
            validation_failure_code: validationFailure?.code,
            validation_failure_path: validationFailure?.path,
          },
          pipelineVersion: CI_PIPELINE_VERSION,
          policyVersion: scan.policyVersion,
          occurredAt: completedAt,
        });
      }
      await this.repository.updateCompanyScanState(
        companyId,
        operationState === "failed" || operationState === "unresolved" || operationState === "blocked"
          ? "failed"
          : "active",
      );
      return {
        ...result,
        code: scan?.safeErrorCode ?? undefined,
        error:
          result.status === "failed" || result.status === "unresolved"
            ? scan?.unresolvedReason ?? "The company scan did not complete."
            : undefined,
        operationId: operation.id,
      };
    } catch (error) {
      // The scan row this request opened can no longer finish; close it so a retry is not blocked.
      await this.repository.failStaleProfileScans({ now: this.now().toISOString(), companyId, olderThanMinutes: 0 }).catch(() => undefined);
      await this.repository.updateCompanyScanState(companyId, "failed");
      await this.failOperation(
        operation.id,
        error,
        "PROFILE_SCAN_FAILED",
        "The company scan stopped before producing a safe result.",
      );
      throw error;
    }
  }

  async updateCompanyLogo(companyId: string, input: Record<string, unknown>) {
    const company = await this.repository.getCompany(companyId);
    if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    let nextUrl: string | null;
    try {
      nextUrl = await validateManualLogoUrl(input.logoUrl, this.fetcher as typeof fetch | undefined);
    } catch (error) {
      throw new CiValidationError(
        error instanceof Error ? error.message : "The logo could not be validated.",
        "INVALID_LOGO",
      );
    }
    const update = chooseLogoUpdate({
      currentUrl: company.logoUrl,
      currentSource: company.logoSource,
      nextUrl,
      nextSource: "manual",
    });
    const logoUpdatedAt = this.now().toISOString();
    await this.repository.updateCompanyLogo({
      id: companyId,
      logoUrl: update.logoUrl,
      logoSource: update.logoSource,
      logoUpdatedAt,
    });
    return { updated: true, logoUrl: update.logoUrl, logoSource: update.logoSource, logoUpdatedAt };
  }

  async retryCompanyProfileAnalysis(
    companyId: string,
    sourceScanId: string,
  ) {
    await this.repository.failStaleProfileScans({ now: this.now().toISOString(), companyId });
    const [company, sourceScan] = await Promise.all([
      this.repository.getCompany(companyId),
      this.repository.getCompanyProfileScan(companyId, sourceScanId),
    ]);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (company.status !== "active") {
      throw new CiValidationError(
        "Restore the company before retrying profile analysis.",
        "ARCHIVED_COMPANY_READ_ONLY",
        409,
      );
    }
    if (!sourceScan) {
      throw new CiValidationError(
        "Company profile scan not found.",
        "COMPANY_PROFILE_SCAN_NOT_FOUND",
        404,
      );
    }
    if (sourceScan.status !== "unresolved" && sourceScan.status !== "failed") {
      throw new CiValidationError(
        "Only unresolved or failed profile scans can be retried.",
        "PROFILE_SCAN_NOT_RETRYABLE",
        409,
      );
    }
    const sourceAssociations = sourceScan.evidence.filter(
      (item): item is typeof item & { evidenceId: string } => Boolean(item.evidenceId),
    );
    if (!sourceAssociations.length) {
      throw new CiValidationError(
        "This scan has no preserved evidence to retry.",
        "PROFILE_SCAN_EVIDENCE_REQUIRED",
        409,
      );
    }
    const evidenceDetails = await Promise.all(
      sourceAssociations.map((item) => this.repository.getEvidence(item.evidenceId)),
    );
    const evidenceDocuments = evidenceDetails.flatMap((evidence, index) => {
      if (!evidence || evidence.companyId !== companyId) return [];
      const metadata = evidence.metadata;
      const citations = Array.isArray(metadata.citations)
        ? metadata.citations.flatMap((citation) =>
            citation && typeof citation === "object" &&
              typeof (citation as { url?: unknown }).url === "string"
              ? [(citation as { url: string }).url]
              : []
          )
        : [];
      const canonicalUrl =
        citations[0] ??
        evidence.canonicalUrl ??
        evidence.originalUrl ??
        sourceAssociations[index].canonicalUrl;
      return [{
        id: evidence.id,
        canonicalUrl,
        sourceUrls: citations.length ? citations : undefined,
        evidenceTier:
          metadata.evidence_tier === "secondary"
            ? "secondary" as const
            : "primary" as const,
        title: evidence.title,
        normalizedContent: evidence.normalizedContent,
      }];
    });
    if (!evidenceDocuments.length) {
      throw new CiValidationError(
        "The preserved evidence records could not be loaded.",
        "PROFILE_SCAN_EVIDENCE_UNAVAILABLE",
        409,
      );
    }

    const retryOf = await this.repository.getLatestOperationForScan(sourceScanId);
    const operation = await this.beginOperation({
      operationType: "company_profile_analysis_retry",
      companyId,
      retryOfId: retryOf?.id ?? null,
      stage: "queued",
      message: "Profile analysis retry is queued from preserved evidence.",
      resultRoute: `/competitive-intelligence/companies/${companyId}`,
    });
    const startedAt = this.now().toISOString();
    const retryScanId = this.id();
    const retryScan: CiCompanyProfileScan = {
      id: retryScanId,
      companyId,
      trigger: "manual",
      status: "analyzing",
      companyUpdatedAt: company.updatedAt,
      taskId: null,
      feedbackToken: null,
      providerId: null,
      modelId: null,
      policyVersion: null,
      instructionVersion: CI_PROFILE_SCAN_INSTRUCTION_VERSION,
      schemaVersion: CI_PROFILE_SCAN_SCHEMA_VERSION,
      scanVersion: CI_PROFILE_SCAN_VERSION,
      safeErrorCode: null,
      unresolvedReason: null,
      reviewOutcome: null,
      startedAt,
      completedAt: null,
      evidence: [],
      suggestions: [],
    };
    try {
      await this.repository.createCompanyProfileScanRun(retryScan);
      for (const [index, association] of sourceAssociations.entries()) {
        if (!evidenceDetails[index]) continue;
        await this.repository.addCompanyProfileScanEvidence({
          scanId: retryScanId,
          evidenceId: association.evidenceId,
          canonicalUrl: association.canonicalUrl,
          collectionStatus: "reused",
          errorCode: null,
        });
      }
      const result = await analyzeCompanyProfileEvidence({
        company,
        scanId: retryScanId,
        evidenceDocuments,
        repository: this.repository,
        router: this.router,
        now: this.now,
        id: this.id,
        onProgress: async (progress) => {
          await this.repository.updateOperation(operation.id, {
            state: "running",
            stage: progress.stage,
            completedUnits: progress.completedUnits,
            totalUnits: progress.totalUnits ?? null,
            message: progress.message,
            scanId: retryScanId,
            startedAt,
            heartbeatAt: this.now().toISOString(),
          });
        },
      });
      const validationFailure =
        "validationFailure" in result ? result.validationFailure : undefined;
      const scan = await this.repository.getCompanyProfileScan(companyId, retryScanId);
      const completedAt = this.now().toISOString();
      const operationState =
        result.status === "pending_review"
          ? "awaiting_review"
          : result.status === "completed"
            ? "succeeded"
            : "unresolved";
      await this.repository.updateOperation(operation.id, {
        scanId: retryScanId,
        state: operationState,
        stage: result.status,
        completedUnits: operationState === "unresolved" ? 4 : 6,
        totalUnits: 6,
        message:
          operationState === "awaiting_review"
            ? "Profile suggestions from preserved evidence await review."
            : operationState === "succeeded"
              ? "Profile analysis retry completed from preserved evidence."
              : scan?.unresolvedReason ??
                "Preserved evidence remains safe, but the analysis retry is unresolved.",
        safeErrorCode: scan?.safeErrorCode ?? null,
        retryable:
          operationState === "unresolved" &&
          isRetryableProfileScanFailure(scan?.safeErrorCode),
        attemptCount: result.attemptCount,
        completedAt: operationState === "awaiting_review" ? null : completedAt,
        heartbeatAt: completedAt,
        resultRoute:
          operationState === "awaiting_review"
            ? `/competitive-intelligence/companies/${companyId}?scan=${retryScanId}#profile-scan-review`
            : `/competitive-intelligence/companies/${companyId}`,
      });
      if (operationState === "awaiting_review" || operationState === "succeeded") {
        await this.resolveRecoveredIssues(
          operation.id,
          { issueTypes: ["scan", "profile_extraction"], companyId },
          "retry_from_evidence",
          "A linked analysis-only retry reached review or completed successfully.",
        );
      } else if (scan) {
        const safeErrorCode = scan.safeErrorCode ?? "PROFILE_EXTRACTION_UNRESOLVED";
        await this.repository.recordOperationalIssue({
          id: this.id(),
          eventId: this.id(),
          fingerprint: `profile_extraction|${companyId}|${safeErrorCode}|analysis`,
          issueType: "profile_extraction",
          companyId,
          scanId: retryScanId,
          evidenceId: sourceAssociations[0]?.evidenceId ?? null,
          stage: "profile_analysis",
          safeErrorCode,
          preservedWork: `${evidenceDocuments.length} immutable evidence record(s) remain available.`,
          failedWork: "The profile extraction retry did not produce an acceptable result.",
          retryability: "Safe to retry again without recollecting evidence.",
          primaryAction: "Retry analysis",
          primaryActionRoute: `/competitive-intelligence/issues?category=analysis&code=${encodeURIComponent(safeErrorCode)}`,
          alternativeActions: [{
            label: "Inspect company history",
            route: `/competitive-intelligence/companies/${companyId}`,
          }],
          operationId: operation.id,
          safeDetails: {
            scan_id: retryScanId,
            source_scan_id: sourceScanId,
            attempt_count: result.attemptCount,
            validation_failure_code: validationFailure?.code,
            validation_failure_path: validationFailure?.path,
          },
          pipelineVersion: CI_PIPELINE_VERSION,
          policyVersion: scan.policyVersion,
          occurredAt: completedAt,
        });
      }
      return {
        ...result,
        code: scan?.safeErrorCode ?? undefined,
        error:
          result.status === "unresolved"
            ? scan?.unresolvedReason ?? "The profile analysis retry did not complete."
            : undefined,
        operationId: operation.id,
        sourceScanId,
        reusedEvidenceCount: evidenceDocuments.length,
      };
    } catch (error) {
      await this.repository.updateCompanyProfileScanRun(retryScanId, {
        status: "failed",
        safeErrorCode: "PROFILE_ANALYSIS_RETRY_FAILED",
        unresolvedReason:
          "The analysis-only retry stopped before producing a safe result.",
        completedAt: this.now().toISOString(),
      }).catch(() => undefined);
      await this.failOperation(
        operation.id,
        error,
        "PROFILE_ANALYSIS_RETRY_FAILED",
        "The analysis-only retry stopped before producing a safe result.",
      );
      throw error;
    }
  }

  async reviewCompanyProfileScan(
    companyId: string,
    scanId: string,
    input: Record<string, unknown>,
  ) {
    const [company, scan] = await Promise.all([
      this.repository.getCompany(companyId),
      this.repository.getCompanyProfileScan(companyId, scanId),
    ]);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (!scan) {
      throw new CiValidationError(
        "Company profile scan not found.",
        "COMPANY_PROFILE_SCAN_NOT_FOUND",
        404,
      );
    }
    if (scan.status !== "pending_review") {
      throw new CiValidationError(
        "This profile scan is not awaiting review.",
        "COMPANY_PROFILE_SCAN_NOT_REVIEWABLE",
        409,
      );
    }
    const profileSuggestions = scan.suggestions.filter(
      (suggestion) => suggestion.status === "pending",
    );
    if (profileSuggestions.length && !isReviewedCompanyVersionCurrent(
      company.updatedAt,
      scan.companyUpdatedAt,
      input.companyUpdatedAt,
    )) {
      throw new CiValidationError(
        "The company changed again while this review was open. Refresh the latest profile and review every suggestion again.",
        "COMPANY_SCAN_REVIEW_CONFLICT",
        409,
      );
    }
    const profileReview = resolveCompanyProfileReview(
      companyProfile(company),
      scan.suggestions,
      input.decisions ?? [],
    );
    const knowledgeReview = resolveCompanyKnowledgeReview(
      scan.knowledgeCandidates ?? [],
      input.knowledgeDecisions ?? [],
    );
    const accepted = profileReview.accepted + knowledgeReview.accepted;
    const edited = profileReview.edited || knowledgeReview.edited;
    const reviewOutcome = accepted === 0
      ? "rejected" as const
      : edited
        ? "accepted_with_edits" as const
        : "accepted" as const;
    const {
      after,
      decisions,
    } = profileReview;
    const validatedFields = [
      ...new Set([
        ...company.validatedFields,
        ...decisions.filter((decision) => decision.applied).map((decision) => decision.fieldName),
      ]),
    ];
    const updatedAt = nextUpdatedAt(this.now(), company.updatedAt);
    await this.repository.applyCompanyProfileReview({
      companyId,
      scanId,
      expectedUpdatedAt: company.updatedAt,
      updatedAt,
      revisionId: this.id(),
      before: companyProfile(company),
      after,
      slug: slugifyCompany(after.name),
      reviewOutcome,
      validatedFields,
      decisions,
      knowledgeDecisions: knowledgeReview.decisions.map((decision) => ({
        ...decision,
        itemId: decision.applied ? this.id() : null,
        sourceIds: decision.applied
          ? decision.candidate.evidenceReferences.map(() => this.id())
          : [],
      })),
    });
    let routerFeedback = "not_available";
    if (scan.taskId && scan.feedbackToken) {
      try {
        await (this.router ?? getServerAiRouter()).submitFeedback({
          taskId: scan.taskId,
          feedbackToken: scan.feedbackToken,
          moduleId: "competitor-intelligence",
          outcome: reviewOutcome,
          scores: { correctness: accepted ? 4 : 1, usefulness: accepted ? 4 : 1 },
          reasonCodes: accepted ? [] : ["not_actionable"],
          editedOutputProvided: edited,
          metadata: {
            company_id: companyId,
            scan_id: scanId,
            accepted_count: accepted,
            rejected_count:
              decisions.length + knowledgeReview.decisions.length - accepted,
            knowledge_item_count: knowledgeReview.accepted,
          },
        });
        routerFeedback = "submitted";
      } catch {
        routerFeedback = "failed";
      }
    }
    return {
      updated: true,
      reviewOutcome,
      knowledgeItemsCreated: knowledgeReview.accepted,
      routerFeedback,
    };
  }

  async proposeProfileUpdate(
    evidenceId: string,
    input: Record<string, unknown>,
  ) {
    const evidence = await this.repository.getEvidence(evidenceId);
    if (!evidence || evidence.archivedAt) {
      throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
    }
    const operation = await this.beginOperation({
      operationType: "evidence_profile_proposal",
      companyId: evidence.companyId,
      evidenceId,
      stage: "queued",
      message: "Profile proposal analysis is queued in this request.",
      resultRoute: `/competitive-intelligence/evidence/${evidenceId}`,
    });
    try {
      const result = await runEvidenceProfileProposal(evidenceId, input, {
        repository: this.repository,
        operationId: operation.id,
        router: this.router,
        now: this.now,
        id: this.id,
      });
      if (result.status === "unresolved") {
        const completedAt = this.now().toISOString();
        const proposal = await this.repository.getProfileProposal(result.proposalId);
        await this.repository.recordOperationalIssue({
          id: this.id(),
          eventId: this.id(),
          fingerprint: `profile_extraction|${evidenceId}|profile_proposal|${proposal?.safeErrorCode ?? "PROFILE_PROPOSAL_UNRESOLVED"}`,
          issueType: "profile_extraction",
          companyId: evidence.companyId,
          evidenceId,
          proposalId: result.proposalId,
          stage: "profile_proposal",
          safeErrorCode: proposal?.safeErrorCode ?? "PROFILE_PROPOSAL_UNRESOLVED",
          preservedWork: "The immutable evidence, annotation, and proposal context remain available.",
          failedWork: "No acceptable evidence-backed profile proposal was produced.",
          retryability: "Safe to retry the proposal without recollecting evidence.",
          primaryAction: "Retry profile proposal",
          primaryActionRoute: `/competitive-intelligence/evidence/${evidenceId}#profile-proposal`,
          alternativeActions: [
            { label: "Review evidence", route: `/competitive-intelligence/evidence/${evidenceId}` },
            { label: "Acknowledge insufficiency", action: "acknowledge_insufficient" },
          ],
          operationId: operation.id,
          canonicalUrl: evidence.canonicalUrl,
          safeDetails: { proposal_id: result.proposalId },
          pipelineVersion: CI_PIPELINE_VERSION,
          policyVersion: proposal?.policyVersion,
          occurredAt: completedAt,
        });
      } else {
        await this.resolveRecoveredIssues(
          operation.id,
          { issueTypes: ["profile_extraction"], evidenceId },
          "profile_proposal_retry",
          "A linked evidence profile proposal completed or reached review.",
        );
      }
      return { ...result, companyId: evidence.companyId };
    } catch (error) {
      await this.failOperation(
        operation.id,
        error,
        "PROFILE_PROPOSAL_FAILED",
        "The proposal stopped without changing the company profile.",
      );
      throw error;
    }
  }

  async reviewEvidenceProfileProposal(
    companyId: string,
    proposalId: string,
    input: Record<string, unknown>,
  ) {
    const [company, proposal] = await Promise.all([
      this.repository.getCompany(companyId),
      this.repository.getProfileProposal(proposalId),
    ]);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (!proposal || proposal.companyId !== companyId) {
      throw new CiValidationError(
        "Evidence profile proposal not found.",
        "PROFILE_PROPOSAL_NOT_FOUND",
        404,
      );
    }
    if (proposal.status !== "pending_review") {
      throw new CiValidationError(
        "This profile proposal is not awaiting review.",
        "PROFILE_PROPOSAL_NOT_REVIEWABLE",
        409,
      );
    }
    if (company.updatedAt !== proposal.companyUpdatedAt) {
      throw new CiValidationError(
        "The company changed after this proposal. Review it against the latest profile.",
        "COMPANY_PROPOSAL_REVIEW_CONFLICT",
        409,
      );
    }
    const resolved = resolveCompanyProfileReview(
      companyProfile(company),
      proposal.suggestions,
      input.decisions,
    );
    const updatedAt = nextUpdatedAt(this.now(), proposal.companyUpdatedAt);
    const suggestionById = new Map(
      proposal.suggestions.map((suggestion) => [suggestion.id, suggestion]),
    );
    const decisions = resolved.decisions.map((decision) => ({
      ...decision,
      fieldName: suggestionById.get(decision.suggestionId)?.fieldName ?? "notes",
    }));
    const validatedFields = [
      ...new Set([
        ...company.validatedFields,
        ...decisions.filter((decision) => decision.applied).map((decision) => decision.fieldName),
      ]),
    ];
    await this.repository.applyEvidenceProfileProposalReview({
      companyId,
      proposalId,
      operationId: proposal.operationId,
      evidenceId: proposal.evidenceId,
      expectedUpdatedAt: proposal.companyUpdatedAt,
      updatedAt,
      revisionId: this.id(),
      before: companyProfile(company),
      after: resolved.after,
      slug: slugifyCompany(resolved.after.name),
      reviewOutcome: resolved.reviewOutcome,
      reviewedBy: "user",
      validatedFields,
      decisions,
      provenanceIds: decisions.filter((decision) => decision.applied).map(() => this.id()),
    });
    let routerFeedback = "not_available";
    if (proposal.taskId && proposal.feedbackToken) {
      try {
        await (this.router ?? getServerAiRouter()).submitFeedback({
          taskId: proposal.taskId,
          feedbackToken: proposal.feedbackToken,
          moduleId: "competitor-intelligence",
          outcome: resolved.reviewOutcome,
          scores: {
            correctness: resolved.accepted ? 4 : 1,
            usefulness: resolved.accepted ? 4 : 1,
          },
          reasonCodes: resolved.accepted ? [] : ["not_actionable"],
          editedOutputProvided: resolved.edited,
          metadata: {
            company_id: companyId,
            evidence_id: proposal.evidenceId,
            proposal_id: proposalId,
            accepted_count: resolved.accepted,
          },
        });
        routerFeedback = "submitted";
      } catch {
        routerFeedback = "failed";
      }
    }
    return {
      updated: true,
      reviewOutcome: resolved.reviewOutcome,
      routerFeedback,
    };
  }

  async discardAwaitingReview(
    operationId: string,
    input: Record<string, unknown> = {},
  ) {
    const operation = await this.repository.getOperation(operationId);
    if (!operation) {
      throw new CiValidationError(
        "Review operation not found.",
        "REVIEW_OPERATION_NOT_FOUND",
        404,
      );
    }
    if (operation.state !== "awaiting_review") {
      throw new CiValidationError(
        "This operation is no longer awaiting review.",
        "REVIEW_OPERATION_NOT_DISCARDABLE",
        409,
      );
    }
    if (!operation.scanId && !operation.proposalId) {
      throw new CiValidationError(
        "This review type cannot be discarded safely.",
        "REVIEW_OPERATION_UNSUPPORTED",
        409,
      );
    }
    let policyVersion: string | null = null;
    if (operation.scanId) {
      if (!operation.companyId) {
        throw new CiValidationError(
          "The review operation is missing its company scope.",
          "REVIEW_OPERATION_SCOPE_MISSING",
          409,
        );
      }
      const scan = await this.repository.getCompanyProfileScan(
        operation.companyId,
        operation.scanId,
      );
      if (!scan || scan.status !== "pending_review") {
        throw new CiValidationError(
          "The linked profile scan is no longer awaiting review.",
          "COMPANY_PROFILE_SCAN_NOT_REVIEWABLE",
          409,
        );
      }
      policyVersion = scan.policyVersion;
    }
    if (operation.proposalId) {
      const proposal = await this.repository.getProfileProposal(operation.proposalId);
      if (!proposal || proposal.status !== "pending_review") {
        throw new CiValidationError(
          "The linked profile proposal is no longer awaiting review.",
          "PROFILE_PROPOSAL_NOT_REVIEWABLE",
          409,
        );
      }
      policyVersion = proposal.policyVersion;
    }
    const completedAt = this.now().toISOString();
    const userReason =
      boundedText(input.reason, "Discard reason", { max: 500 }) ||
      "Reviewer intentionally discarded the pending review.";
    await this.repository.discardAwaitingReview({
      operationId,
      signalId: this.id(),
      scanId: operation.scanId,
      proposalId: operation.proposalId,
      userReason,
      pipelineVersion: CI_PIPELINE_VERSION,
      policyVersion,
      completedAt,
    });
    return {
      operationId,
      state: "succeeded" as const,
      reviewOutcome: "discarded" as const,
      retained: {
        evidence: true,
        suggestions: true,
      },
    };
  }

  async createSource(companyId: string, input: Record<string, unknown>) {
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (company.status !== "active") throw new CiValidationError("Archived companies are read-only.", "COMPANY_ARCHIVED", 409);
    const rawUrl = boundedText(input.url, "Source URL", {
      required: true,
      max: 2_000,
    });
    const canonicalUrl = normalizePublicUrl(rawUrl);
    const label =
      boundedText(input.label, "Source label", { max: 160 }) ||
      new URL(canonicalUrl).hostname;
    const cadence = Math.min(720, Math.max(1, Number(input.cadenceHours) || 168));
    const now = this.now().toISOString();
    const source: CiSource = {
      id: this.id(),
      companyId,
      sourceType:
        boundedText(input.sourceType, "Source type", { max: 60 }) || "website",
      label,
      url: rawUrl,
      canonicalUrl,
      enabled: true,
      isOfficialSource: company.category === "industry_governance" && isTruthyFlag(input.isOfficialSource),
      cadenceHours: cadence,
      etag: null,
      lastModified: null,
      lastCheckedAt: null,
      nextDueAt: now,
      latestStatus: "not_checked",
      enabledBeforeArchive: null,
      statusBeforeArchive: null,
      reliabilityGrade: null,
      gradeOverride: null,
      registerNote: null,
      monitoringState: "monitor",
      createdAt: now,
      updatedAt: now,
    };
    source.reliabilityGrade = effectiveGrade(source).code;
    return this.repository.createSource(source);
  }

  async decideSourceCandidate(candidateId: string, input: Record<string, unknown>) {
    const candidate = await this.repository.getSourceCandidate(candidateId);
    if (!candidate) throw new CiValidationError("Discovered source not found.", "SOURCE_CANDIDATE_NOT_FOUND", 404);
    const company = await this.repository.getCompany(candidate.companyId);
    if (!company || company.status !== "active") throw new CiValidationError("Archived or unavailable companies cannot change sources.", "COMPANY_ARCHIVED", 409);
    if (input.decision !== "monitor" && input.decision !== "ignore") throw new CiValidationError("Choose configure for manual capture or ignore.", "SOURCE_DECISION_INVALID", 400);
    let sourceId: string | null = null;
    if (input.decision === "monitor") {
      if (candidate.accessMode !== "collectable") throw new CiValidationError("This source needs manual access or an adapter. Open the company Sources tab to add supported material.", "SOURCE_ACCESS_UNSUPPORTED", 409);
      const url = normalizePublicUrl(candidate.finalUrl ?? candidate.requestedUrl);
      const existing = (await this.repository.listSources(company.id)).find((source) => source.canonicalUrl === url);
      const source = existing ?? await this.createSource(company.id, {
        url, label: `${candidate.sourceClass.replaceAll("_", " ")} · ${company.name}`, sourceType: candidate.sourceClass,
      });
      sourceId = source.id;
      if (existing && existing.monitoringState !== "monitor") await this.updateSourceRegister(existing.id, { monitoringState: "monitor" });
    }
    await this.repository.decideSourceCandidate(candidateId, input.decision);
    await recordDecision(this.repository, {
      entityType: "source_candidate", entityId: candidateId,
      decision: input.decision === "ignore" ? "ignore" : "accept",
      comment: `Discovered source ${input.decision === "ignore" ? "ignored" : "configured for capture"}.`,
      pattern: { sourceClass: candidate.sourceClass, accessMode: candidate.accessMode },
    }, { id: this.id, now: this.now });
    return { candidateId, decision: input.decision, sourceId, automaticCapture: false };
  }

  /**
   * Source register edits (framework D1). A grade override is a human decision and is
   * recorded as a structured feedback event with the policy versions in force.
   */
  async updateSourceRegister(
    sourceId: string,
    input: { gradeOverride?: unknown; registerNote?: unknown; monitoringState?: unknown; cadenceHours?: unknown; reason?: unknown },
  ) {
    const source = await this.repository.getSource(sourceId);
    if (!source) {
      throw new CiValidationError("Source not found.", "SOURCE_NOT_FOUND", 404);
    }
    if (source.companyStatus === "archived") {
      throw new CiValidationError(
        "Archived-company sources are read-only. Restore the company first.",
        "SOURCE_ARCHIVED_READ_ONLY",
        409,
      );
    }
    const changes: {
      gradeOverride?: string | null;
      registerNote?: string | null;
      monitoringState?: CiSource["monitoringState"];
      cadenceHours?: number;
    } = {};
    if ("cadenceHours" in input) {
      const hours = Number(input.cadenceHours);
      if (!Number.isInteger(hours) || hours < 24 || hours > 720) {
        throw new CiValidationError("A scan interval is between 1 and 30 days.", "INVALID_SCAN_INTERVAL");
      }
      changes.cadenceHours = hours;
    }
    if ("gradeOverride" in input) {
      const raw = input.gradeOverride == null || input.gradeOverride === "" ? null : String(input.gradeOverride);
      const parsed = raw ? parseGrade(raw) : null;
      if (raw && !parsed) {
        throw new CiValidationError(
          "A grade is one letter A–E (source reliability) followed by one digit 1–4 (claim type), for example C2.",
          "INVALID_SOURCE_GRADE",
        );
      }
      changes.gradeOverride = parsed ? formatGrade(parsed) : null;
    }
    if ("registerNote" in input) {
      changes.registerNote = boundedText(input.registerNote, "Register note", { max: 500 }) || null;
    }
    if ("monitoringState" in input) {
      const state = String(input.monitoringState ?? "");
      if (!(CI_SOURCE_MONITORING_STATES as readonly string[]).includes(state)) {
        throw new CiValidationError(
          `Monitoring state must be one of ${CI_SOURCE_MONITORING_STATES.join(", ")}.`,
          "INVALID_MONITORING_STATE",
        );
      }
      changes.monitoringState = state as CiSource["monitoringState"];
    }
    const now = this.now().toISOString();
    const updated = await this.repository.updateSourceRegister(sourceId, changes, now);
    if ("gradeOverride" in changes && changes.gradeOverride !== source.gradeOverride) {
      const before = effectiveGrade(source);
      await recordDecision(this.repository, {
        entityType: "source",
        entityId: sourceId,
        decision: "grade_override",
        reason: boundedText(input.reason, "Override reason", { max: 500 }) || null,
        comment: `Grade ${before.code} → ${changes.gradeOverride ?? `${before.defaultGrade.reliability}${before.defaultGrade.claimType} (default)`}`,
        pattern: {
          sourceClass: before.sourceClass,
          host: safeHost(source.canonicalUrl),
          claimType: (changes.gradeOverride ? parseGrade(changes.gradeOverride) : before.defaultGrade)?.claimType ?? null,
          fromGrade: before.code,
          toGrade: changes.gradeOverride,
        },
      }, { id: this.id, now: this.now });
    }
    return updated;
  }

  private async persistAndProcessEvidence(input: EvidenceInsert, skipExisting = false) {
    const inserted = skipExisting
      ? await this.repository.insertEvidence(input, true)
      : await this.repository.insertEvidence(input);
    if (inserted === false) return input.id;
    // Shadow only: derived page structure for later phases. Never blocks or changes ingestion.
    await this.repository.recordPageStructureShadow?.(input);
    await this.repository.recordEvidenceChangeShadow?.(input);
    await this.repository.recordGeoShadow?.(input);
    const classifications = classifyEvidenceText(input.normalizedContent);
    await this.repository.replaceDeterministicClassifications(
      input.id,
      classifications,
      this.id,
    );
    // The deterministic buying-stage prior runs with the rest of the deterministic pipeline.
    if (this.repository.signals) {
      const company = await this.repository.getCompany(input.companyId);
      if (company?.category !== "industry_governance") {
        // Stage is advisory: a missing 0031 table must never block evidence ingestion.
        await recordEvidenceStage(this.repository.signals, {
          evidenceId: input.id,
          url: input.canonicalUrl ?? input.originalUrl,
          title: input.title,
          id: this.id,
          now: this.now,
        }).catch(() => null);
      }
    }
    await this.repository.insertProcessingRun({
      id: this.id(),
      evidenceId: input.id,
      pipelineVersion: CI_PIPELINE_VERSION,
      status: "deterministic_completed",
      stages: {
        extraction: "completed",
        cleaning: "completed",
        hashing: "completed",
        exactDeduplication: input.duplicateOfId ? "duplicate_linked" : "unique",
        classification: "completed",
        classifications: classifications.map((item) => item.slug),
        aiAnalysis: "pending",
      },
      errorCode: null,
      aiTaskId: null,
      startedAt: input.retrievedAt,
      completedAt: this.now().toISOString(),
    });
    return input.id;
  }

  /** `trusted` is built server-side from a reviewed import (never from request JSON): the review record and the version chain. */
  async capturePlainText(input: Record<string, unknown>, trusted: { review?: Record<string, unknown>; supersedes?: { id: string; versionNumber: number } | null; fields?: Record<string, string> } = {}) {
    const companyId = boundedText(input.companyId, "Company", { required: true });
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    const emailId = boundedText(input.emailId, "Email", { max: 100 });
    const originalContent = boundedText(emailId && typeof input.content === "string" ? redactEmailIntelligenceText(input.content) : input.content, "Evidence text", {
      required: true,
      max: 1_000_000,
    });
    const normalizedContent = normalizeEvidenceText(originalContent);
    const normalizedHash = await sha256(normalizedContent);
    const originalUrl = boundedText(input.originalUrl, "Original URL", { max: 2_000 });
    const labels = parseLabels(input.labels);
    const file = parseFileMeta(input.file);
    const duplicateOfId = await this.repository.findEvidenceByHash(
      companyId,
      normalizedHash,
    );
    const now = this.now().toISOString();
    const evidenceId = await this.persistAndProcessEvidence({
      id: emailId ? `email-text-${await sha256(JSON.stringify([companyId, emailId]))}` : this.id(),
      companyId,
      sourceId: null,
      versionNumber: trusted.supersedes ? trusted.supersedes.versionNumber + 1 : 1,
      previousEvidenceId: trusted.supersedes?.id ?? null,
      duplicateOfId,
      originalUrl: originalUrl ? normalizePublicUrl(originalUrl) : null,
      canonicalUrl: originalUrl ? normalizePublicUrl(originalUrl) : null,
      title: boundedText(emailId && typeof input.title === "string" ? redactEmailIntelligenceText(input.title) : input.title, "Title", { required: true, max: 300 }),
      author: boundedText(emailId && typeof input.author === "string" ? redactEmailIntelligenceText(input.author) : input.author, "Author", { max: 200 }) || null,
      language: boundedText(input.language, "Language", { max: 30 }) || null,
      mediaType: "text/plain",
      publishedAt: boundedText(input.publishedAt, "Publication date", { max: 40 }) || null,
      retrievedAt: now,
      originalContent,
      normalizedContent,
      originalHash: await sha256(originalContent),
      normalizedHash,
      isOfficialSource: company.category === "industry_governance" && isTruthyFlag(input.isOfficialSource),
      metadata: { acquisition: "user_submitted_text", ...(emailId ? { emailId } : {}), ...(file ? { file } : {}), ...(trusted.fields ? { fields: trusted.fields } : {}), ...(trusted.review ? { review: trusted.review } : {}) },
    }, Boolean(emailId));
    if (labels.length) await this.repository.setEvidenceLabels(evidenceId, labels, now);
    return { evidenceId, duplicateOfId };
  }

  async useArchivedSnapshot(input: Record<string, unknown>) {
    const companyId = boundedText(input.companyId, "Company", { required: true });
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (company.status !== "active") {
      throw new CiValidationError(
        "Archived companies are read-only.",
        "ARCHIVED_COMPANY_READ_ONLY",
        409,
      );
    }
    const originalTargetUrl = normalizePublicUrl(
      boundedText(input.originalTargetUrl, "Original target URL", {
        required: true,
        max: 2_000,
      }),
    );
    const snapshotUrl = normalizePublicUrl(
      boundedText(input.snapshotUrl, "Public snapshot URL", {
        required: true,
        max: 2_000,
      }),
    );
    if (snapshotUrl === originalTargetUrl) {
      throw new CiValidationError(
        "Select a distinct public snapshot URL.",
        "SNAPSHOT_URL_REQUIRED",
      );
    }
    const snapshotAt =
      boundedText(input.snapshotAt, "Snapshot date", { max: 50 }) || null;
    if (snapshotAt && !Number.isFinite(new Date(snapshotAt).getTime())) {
      throw new CiValidationError("Snapshot date is invalid.", "INVALID_SNAPSHOT_DATE");
    }
    const issueId = boundedText(input.issueId, "Issue", { max: 100 }) || null;
    const operation = await this.beginOperation({
      operationType: "archived_snapshot_collection",
      companyId,
      stage: "queued",
      message: "The user-selected public snapshot is queued for safe collection.",
      resultRoute: `/competitive-intelligence/companies/${companyId}`,
    });
    const startedAt = this.now().toISOString();
    await this.repository.updateOperation(operation.id, {
      state: "running",
      stage: "snapshot_validation",
      completedUnits: 1,
      totalUnits: 3,
      message: "Validating the selected snapshot with the live collector safety boundary.",
      startedAt,
      heartbeatAt: startedAt,
    });
    try {
      const acquired = await acquirePublicDocument(snapshotUrl, {
        fetcher: this.fetcher,
      });
      if (acquired.status !== "captured") {
        throw new CiValidationError(
          "The selected snapshot did not return collectable content.",
          "SNAPSHOT_NOT_COLLECTABLE",
        );
      }
      const duplicateOfId = await this.repository.findEvidenceByHash(
        companyId,
        acquired.normalizedHash,
      );
      const evidenceId = this.id();
      const retrievedAt = this.now().toISOString();
      await this.persistAndProcessEvidence({
        id: evidenceId,
        companyId,
        sourceId: null,
        versionNumber: 1,
        previousEvidenceId: null,
        duplicateOfId,
        originalUrl: originalTargetUrl,
        canonicalUrl: acquired.finalUrl,
        title: acquired.title,
        author: null,
        language: acquired.language,
        mediaType: acquired.contentType?.split(";")[0] ?? "text/html",
        publishedAt: snapshotAt,
        retrievedAt,
        originalContent: acquired.originalContent,
        normalizedContent: acquired.normalizedContent,
        originalHash: acquired.originalHash,
        normalizedHash: acquired.normalizedHash,
        metadata: {
          acquisition: "user_selected_public_snapshot",
          original_target_url: originalTargetUrl,
          snapshot_url: acquired.finalUrl,
          archive_host: new URL(acquired.finalUrl).hostname,
          snapshot_at: snapshotAt,
          stale_content_warning: true,
          user_initiated: true,
        },
      });
      await this.repository.insertArchiveRetrieval({
        id: this.id(),
        operationId: operation.id,
        issueId,
        companyId,
        originalTargetUrl,
        snapshotUrl: acquired.finalUrl,
        archiveHost: new URL(acquired.finalUrl).hostname,
        snapshotAt,
        retrievedAt,
        initiatedBy: "user",
        evidenceId,
        resolvedIssue: Boolean(issueId),
      });
      await this.repository.updateOperation(operation.id, {
        evidenceId,
        state: "succeeded",
        stage: "completed",
        completedUnits: 3,
        message: "The user-selected snapshot was stored as immutable, snapshot-dated evidence.",
        completedAt: retrievedAt,
        heartbeatAt: retrievedAt,
        resultRoute: `/competitive-intelligence/evidence/${evidenceId}`,
      });
      if (issueId) {
        await this.repository.resolveOperationalIssue({
          issueId,
          signalId: this.id(),
          operationId: operation.id,
          chosenAction: "use_archived_snapshot",
          outcome: "resolved",
          userReason: "A user-selected public snapshot passed normal collection gates.",
          pipelineVersion: CI_PIPELINE_VERSION,
          createdAt: retrievedAt,
          terminal: true,
        });
      }
      return {
        operationId: operation.id,
        evidenceId,
        duplicateOfId,
        archiveHost: new URL(acquired.finalUrl).hostname,
        stale: true,
      };
    } catch (error) {
      await this.failOperation(
        operation.id,
        error,
        "SNAPSHOT_COLLECTION_FAILED",
        "The selected snapshot was not promoted to evidence.",
      );
      throw error;
    }
  }

  async resolveIssue(issueId: string, input: Record<string, unknown>) {
    const chosenAction = boundedText(input.action, "Resolution action", {
      required: true,
      max: 80,
    });
    const allowed = new Set([
      "acknowledge",
      "acknowledge_insufficient",
      "disable_source",
      "policy_recheck",
      "retry_analysis",
      "retry_from_evidence",
      "replacement_source",
    ]);
    if (!allowed.has(chosenAction)) {
      throw new CiValidationError(
        "Resolution action is not supported.",
        "INVALID_RESOLUTION_ACTION",
      );
    }
    const userReason =
      boundedText(input.reason, "Resolution reason", { max: 500 }) || null;
    const terminal =
      chosenAction === "acknowledge" ||
      chosenAction === "acknowledge_insufficient" ||
      chosenAction === "disable_source";
    await this.repository.resolveOperationalIssue({
      issueId,
      signalId: this.id(),
      chosenAction,
      outcome:
        chosenAction === "acknowledge_insufficient"
          ? "acknowledged"
          : terminal
            ? "resolved"
            : "selected",
      userReason,
      pipelineVersion: CI_PIPELINE_VERSION,
      createdAt: this.now().toISOString(),
      terminal,
    });
    return { recorded: true, terminal };
  }

  /** Read the durable outcome of one Capture request without scanning or calling any provider. */
  async sourceScanResult(sourceId: string, requestId: string): Promise<SourceScanOutcome> {
    const operation = await this.repository.getOperationByCorrelationKey(`source-scan:${requestId}:${sourceId}`);
    if (!operation || operation.sourceId !== sourceId || operation.operationType !== "source_collection") {
      return { status: "not_started", operationId: null, evidenceId: null, message: "No saved capture was found for this request." };
    }
    const base = { operationId: operation.id, evidenceId: operation.evidenceId ?? null, message: operation.message, code: operation.safeErrorCode ?? undefined };
    if (operation.state === "queued" || operation.state === "running") {
      const stale = this.now().getTime() - Date.parse(operation.heartbeatAt ?? operation.createdAt) >= 15 * 60_000;
      return stale
        ? { ...base, status: "stale", message: "This capture stopped reporting progress. Earlier evidence is unchanged; capture again to retry." }
        : { ...base, status: "running" };
    }
    if (operation.state === "succeeded") return { ...base, status: operation.stage === "unchanged" ? "unchanged" : "captured" };
    return { ...base, status: operation.state === "blocked" ? "blocked" : "failed" };
  }

  async scanSource(sourceId: string, options: { userInitiated?: boolean; requestId?: string } = {}): Promise<SourceScanOutcome | { status: "unchanged" | "captured"; evidenceId: string | null; operationId: string }> {
    const source = await this.repository.getSource(sourceId);
    if (!source) {
      throw new CiValidationError("Source not found.", "SOURCE_NOT_FOUND", 404);
    }
    if (source.companyStatus === "archived") {
      throw new CiValidationError(
        "Archived-company sources are suspended and read-only.",
        "ARCHIVED_SOURCE_SUSPENDED",
        409,
      );
    }
    const operationId = this.id();
    const operation = await this.beginOperation({
      id: operationId,
      operationType: "source_collection",
      companyId: source.companyId,
      sourceId,
      correlationKey: options.requestId ? `source-scan:${options.requestId}:${sourceId}` : null,
      stage: "queued",
      message: "Source collection is queued in this request.",
      resultRoute: `/competitive-intelligence/companies/${source.companyId}`,
    });
    // The unique correlation key makes a replayed or simultaneous Capture share one run.
    if (options.requestId && operation.id !== operationId) return this.sourceScanResult(sourceId, options.requestId);
    const startedAt = this.now().toISOString();
    await this.repository.updateOperation(operation.id, {
      state: "running",
      stage: "live_source_collection",
      totalUnits: 3,
      message: "Validating policy and collecting the live public source.",
      startedAt,
      heartbeatAt: startedAt,
    });
    try {
      const result = await this.performSourceScan(sourceId, options);
      const completedAt = this.now().toISOString();
      await this.repository.updateOperation(operation.id, {
        evidenceId: result.evidenceId,
        state: "succeeded",
        stage: result.status,
        completedUnits: 3,
        message:
          result.status === "unchanged"
            ? "The source was checked and remains unchanged."
            : "A new immutable evidence version was collected.",
        completedAt,
        heartbeatAt: completedAt,
        resultRoute: result.evidenceId
          ? `/competitive-intelligence/evidence/${result.evidenceId}`
          : `/competitive-intelligence/companies/${source.companyId}`,
      });
      await this.resolveRecoveredIssues(
        operation.id,
        { issueTypes: ["source"], sourceId },
        "source_retry",
        "A linked source collection completed successfully.",
      );
      return { ...result, operationId: operation.id };
    } catch (error) {
      const completedAt = this.now().toISOString();
      const safeErrorCode =
        error instanceof CiValidationError ? error.code : "SOURCE_SCAN_FAILED";
      const ladderFailed = error instanceof BlockedAfterFallbackError;
      const blocked =
        ladderFailed ||
        safeErrorCode === "ROBOTS_BLOCKED" ||
        safeErrorCode === "AUTHENTICATION_REQUIRED";
      await this.repository.updateOperation(operation.id, {
        state: blocked ? "blocked" : "failed",
        stage: "live_source_collection",
        completedUnits: 1,
        totalUnits: 3,
        message: blocked
          ? "An external access rule blocked collection; no evidence was fabricated."
          : "The live source did not produce useful evidence.",
        safeErrorCode,
        retryable: !blocked,
        completedAt,
        heartbeatAt: completedAt,
      });
      await this.repository.recordOperationalIssue({
        id: this.id(),
        eventId: this.id(),
        fingerprint: `source|${source.id}|live_source_collection|${safeErrorCode}`,
        issueType: "source",
        companyId: source.companyId,
        sourceId: source.id,
        stage: "live_source_collection",
        safeErrorCode,
        preservedWork: "Source configuration and earlier immutable evidence remain available.",
        failedWork: ladderFailed
          ? describeBlockedAttempts(error.tried)
          : "The latest live-source collection did not produce evidence.",
        retryability: ladderFailed
          ? BLOCKED_ISSUE_COPY.retryability
          : blocked
            ? "No automatic retry. A user may recheck policy or choose an allowed alternative."
            : "A user-initiated retry is safe.",
        primaryAction: ladderFailed ? BLOCKED_ISSUE_COPY.primaryAction : blocked ? "Use archived snapshot" : "Retry source",
        primaryActionRoute: ladderFailed
          ? BLOCKED_ISSUE_COPY.nextActionRoute
          : `/competitive-intelligence/issues?category=source&code=${encodeURIComponent(safeErrorCode)}`,
        alternativeActions: ladderFailed ? [] : [
          { label: "Add an allowed source", route: `/competitive-intelligence/companies/${source.companyId}` },
          { label: "Submit public text", route: "/competitive-intelligence/evidence#capture" },
        ],
        operationId: operation.id,
        canonicalUrl: source.canonicalUrl,
        safeDetails: { source_id: source.id, ...(ladderFailed ? { automatic_routes_tried: error.tried } : {}) },
        pipelineVersion: CI_PIPELINE_VERSION,
        occurredAt: completedAt,
      });
      throw error;
    }
  }

  private async performSourceScan(sourceId: string, options: { userInitiated?: boolean } = {}) {
    const source = await this.repository.getSource(sourceId);
    if (!source) {
      throw new CiValidationError("Source not found.", "SOURCE_NOT_FOUND", 404);
    }
    const checkedAt = this.now().toISOString();
    if (!await this.repository.claimSourceScan(sourceId, checkedAt)) {
      throw new CiValidationError(
        "This source is already being scanned or is disabled.",
        "SOURCE_SCAN_CONFLICT",
        409,
      );
    }
    const startedAt = Date.now();
    let nextDueAt = new Date(
      this.now().getTime() + source.cadenceHours * 3_600_000,
    ).toISOString();
    try {
      if (isIdentityHeld(source)) {
        throw new SourceAcquisitionError("This source is held because it may belong to a different organisation. Confirm it on the company's Sources tab to resume.", "SOURCE_IDENTITY_MISMATCH");
      }
      let acquired: AcquiredDocument;
      if (isLinkedInCompanyUrl(source.canonicalUrl)) {
        acquired = await acquireLinkedInSnippets(source.canonicalUrl, {
          fetcher: this.fetcher as typeof fetch | undefined,
        });
      } else {
        const host = new URL(source.canonicalUrl).hostname;
        const now = this.now();
        const robotsOverride = await this.repository.hostOverrideActive(host, now.getTime());
        const ledger = await this.repository.getHostRoute(host);
        let blockedError: { code: string; httpStatus: number | null } | null = null;
        let direct: AcquiredDocument | null = null;
        const directDue = shouldTryDirect(ledger, now, options);
        if (directDue) {
          try {
            direct = await acquirePublicDocument(source.canonicalUrl, {
              fetcher: this.fetcher,
              etag: source.etag,
              lastModified: source.lastModified,
              robotsOverride,
            });
          } catch (error) {
            if (error instanceof SourceAcquisitionError && isBlockedFailure(error.code, error.httpStatus)) {
              blockedError = { code: error.code, httpStatus: error.httpStatus };
            } else {
              throw error;
            }
          }
        } else {
          blockedError = { code: ledger?.blockedCode ?? "ROBOTS_BLOCKED", httpStatus: null };
        }
        if (direct) {
          acquired = direct;
          if (ledger?.state === "blocked") {
            await this.repository.recordHostRoute({
              host, state: "ok", lastRoute: "direct", blockedCode: null, directAttempted: true,
              nextDirectRetryAt: null, tried: null, now: now.toISOString(),
            });
          }
        } else {
          const ladder = await runFallbackLadder(orderedRoutes(ledger), {
            feed: () => acquireFeedRoute(source.canonicalUrl, { fetcher: this.fetcher, robotsOverride }),
            search_snippets: () => acquireSnippetRoute(source.canonicalUrl, { fetcher: this.fetcher }),
          });
          // A blocked host is looked at weekly, not daily, whatever the route result.
          nextDueAt = new Date(Math.max(Date.parse(nextDueAt), now.getTime() + BLOCKED_RETRY_MS)).toISOString();
          await this.repository.recordHostRoute({
            host, state: "blocked", lastRoute: ladder.ok ? ladder.route : null,
            blockedCode: blockedError?.code ?? "ROBOTS_BLOCKED", directAttempted: directDue,
            nextDirectRetryAt: directDue ? nextDirectRetryAt(now) : ledger?.nextDirectRetryAt ?? nextDirectRetryAt(now),
            tried: ladder.tried, now: now.toISOString(),
          });
          if (!ladder.ok) {
            throw new BlockedAfterFallbackError(blockedError?.code ?? "ROBOTS_BLOCKED", blockedError?.httpStatus ?? null, ladder.tried);
          }
          acquired = ladder.document;
        }
      }
      const latest = await this.repository.latestEvidenceForSource(source.id);
      if (acquired.status !== "unchanged") {
        const company = await this.repository.getCompany(source.companyId);
        const mismatch = company ? sourceIdentityMismatch({ company, source, title: acquired.title, text: acquired.normalizedContent }) : null;
        if (mismatch) {
          await this.repository.updateSourceRegister(sourceId, { monitoringState: "blocked", registerNote: mismatch }, checkedAt);
          throw new SourceAcquisitionError(mismatch, "SOURCE_IDENTITY_MISMATCH");
        }
      }
      if (
        acquired.status === "unchanged" ||
        (latest && latest.normalizedHash === acquired.normalizedHash)
      ) {
        await this.repository.recordSourceCheck({
          id: this.id(),
          sourceId,
          status: "unchanged",
          httpStatus: acquired.httpStatus,
          requestedUrl: acquired.requestedUrl,
          finalUrl: acquired.finalUrl,
          contentType: acquired.contentType,
          etag: acquired.etag,
          lastModified: acquired.lastModified,
          originalHash: acquired.originalHash || null,
          normalizedHash: acquired.normalizedHash || latest?.normalizedHash || null,
          evidenceId: latest?.id ?? null,
          errorCode: null,
          errorMessage: null,
          checkedAt,
          durationMs: Date.now() - startedAt,
        }, nextDueAt);
        return { status: "unchanged" as const, evidenceId: latest?.id ?? null };
      }
      const evidenceId = this.id();
      const duplicateOfId = await this.repository.findEvidenceByHash(
        source.companyId,
        acquired.normalizedHash,
        source.id,
      );
      await this.persistAndProcessEvidence({
        id: evidenceId,
        companyId: source.companyId,
        sourceId: source.id,
        versionNumber: (latest?.versionNumber ?? 0) + 1,
        previousEvidenceId: latest?.id ?? null,
        duplicateOfId,
        originalUrl: acquired.requestedUrl,
        canonicalUrl: acquired.finalUrl,
        title: acquired.title,
        author: null,
        language: acquired.language,
        mediaType: acquired.contentType?.split(";")[0] ?? "text/html",
        publishedAt: null,
        retrievedAt: checkedAt,
        originalContent: acquired.originalContent,
        normalizedContent: acquired.normalizedContent,
        originalHash: acquired.originalHash,
        normalizedHash: acquired.normalizedHash,
        isOfficialSource: source.isOfficialSource,
        metadata: {
          acquisition: "public_source",
          http_status: acquired.httpStatus,
          transport: acquired.transport,
          provider_credits: acquired.providerCredits,
          capture_route: acquired.captureRoute ?? "direct",
          ...(acquired.captureRoute ? { route_note: ROUTE_EVIDENCE_NOTES[acquired.captureRoute] } : {}),
        },
      });
      await this.repository.recordSourceCheck({
        id: this.id(),
        sourceId,
        status: "captured",
        httpStatus: acquired.httpStatus,
        requestedUrl: acquired.requestedUrl,
        finalUrl: acquired.finalUrl,
        contentType: acquired.contentType,
        etag: acquired.etag,
        lastModified: acquired.lastModified,
        originalHash: acquired.originalHash,
        normalizedHash: acquired.normalizedHash,
        evidenceId,
        errorCode: null,
        errorMessage: null,
        checkedAt,
        durationMs: Date.now() - startedAt,
      }, nextDueAt);
      // A changed listing may list new pages: read them now, or ask for an import. Never fails the scan.
      await this.followNewListingPages(source).catch(() => undefined);
      return { status: "captured" as const, evidenceId };
    } catch (error) {
      const acquisition =
        error instanceof SourceAcquisitionError
          ? error
          : new SourceAcquisitionError(
              "The source scan failed.",
              "SOURCE_SCAN_FAILED",
            );
      await this.repository.recordSourceCheck({
        id: this.id(),
        sourceId,
        status:
          acquisition.code === "UNSUPPORTED_CONTENT_TYPE"
            ? "unsupported"
            : acquisition.code === "AUTHENTICATION_REQUIRED"
              ? "authentication_required"
              : acquisition.code === "ROBOTS_BLOCKED"
                ? "blocked"
                : "failed",
        httpStatus: acquisition.httpStatus,
        requestedUrl: source.canonicalUrl,
        finalUrl: null,
        contentType: null,
        etag: null,
        lastModified: null,
        originalHash: null,
        normalizedHash: null,
        evidenceId: null,
        errorCode: acquisition.code,
        errorMessage: acquisition.message,
        checkedAt,
        durationMs: Date.now() - startedAt,
      }, nextDueAt);
      throw acquisition;
    }
  }

  /** Display fields and cadence for one regulator; name and website go through the normal profile update. */
  async updateRegulatorSettings(companyId: string, input: Record<string, unknown>) {
    const company = await this.repository.getCompany(companyId);
    if (!company || company.category !== "industry_governance") {
      throw new CiValidationError("Regulator not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (!isScanCadence(input.scanCadence)) {
      throw new CiValidationError("Background scan must be Off, Every day, Every week or Automatic.", "INVALID_SCAN_CADENCE");
    }
    const shortCode = boundedText(input.shortCode, "Short code", { max: 8 })?.toUpperCase() || null;
    const jurisdiction = boundedText(input.jurisdiction, "Jurisdiction", { max: 80 }) || null;
    const name = typeof input.name === "string" ? input.name.trim() : company.name;
    const websiteUrl = typeof input.websiteUrl === "string" ? input.websiteUrl.trim() : (company.websiteUrl ?? "");
    if (name !== company.name || websiteUrl !== (company.websiteUrl ?? "")) {
      await this.updateCompany(companyId, { name, websiteUrl, expectedUpdatedAt: input.expectedUpdatedAt });
    }
    await this.repository.saveRegulatorSettings(companyId, { shortCode, jurisdiction, scanCadence: input.scanCadence }, this.now().toISOString());
    return { updated: true };
  }

  /**
   * The daily Cron Trigger: scans the enabled sources of regulators whose cadence says they are due.
   * It is the same per-source path as the Capture button (robots, conflict and archive checks included),
   * capped per run, and records the attempt so a failing regulator is retried on its next interval, not daily.
   */
  async scanDueRegulators(options: { maxRegulators?: number; maxSources?: number } = {}) {
    const now = this.now();
    const [regulators, settings, dates] = await Promise.all([
      this.repository.listCompanies({ category: "industry_governance" }),
      this.repository.listRegulatorSettings(),
      this.repository.listRegulatorUpdateDates(),
    ]);
    const due = regulators
      .filter((company) => company.status === "active")
      .map((company) => ({ company, setting: settings.get(company.id) }))
      .filter(({ company, setting }) => setting && isScanDue(setting.scanCadence, setting.lastScheduledRunAt, now, dates.get(company.id) ?? []))
      .sort((left, right) => (left.setting?.lastScheduledRunAt ?? "").localeCompare(right.setting?.lastScheduledRunAt ?? ""))
      .slice(0, Math.min(25, Math.max(1, options.maxRegulators ?? 10)));
    let sourceBudget = Math.min(50, Math.max(1, options.maxSources ?? 25));
    const results: { companyId: string; checked: number; captured: number; failed: number }[] = [];
    for (const { company } of due) {
      const sources = (await this.repository.listSources(company.id)).filter((source) => source.enabled);
      let checked = 0, captured = 0, failed = 0;
      for (const source of sources) {
        if (sourceBudget <= 0) break;
        sourceBudget -= 1;
        try {
          const result = await this.scanSource(source.id);
          checked += 1;
          if (result.status === "captured") captured += 1;
        } catch {
          failed += 1;
        }
      }
      if (!sources.length || checked + failed > 0) {
        const summary = sources.length ? `${checked} checked, ${captured} new, ${failed} failed` : "No enabled sources to check";
        await this.repository.recordScheduledRun(company.id, now.toISOString(), summary);
      }
      results.push({ companyId: company.id, checked, captured, failed });
    }
    return results;
  }

  async scanDueSources(limit = 10, options: { competitorsOnly?: boolean } = {}) {
    const safeLimit = Math.min(25, Math.max(1, limit));
    const sources = await this.repository.listDueSources(
      this.now().toISOString(),
      safeLimit,
      options,
    );
    const results = [];
    for (const source of sources) {
      try {
        results.push({ sourceId: source.id, ...await this.scanSource(source.id) });
      } catch (error) {
        results.push({
          sourceId: source.id,
          status: "failed" as const,
          errorCode:
            error instanceof CiValidationError ? error.code : "SOURCE_SCAN_FAILED",
        });
      }
    }
    return results;
  }

  /** Dated pages a source's feed or sitemap lists; robots and fetch limits apply as for any capture. */
  private async backfillEntries(source: CiSource) {
    const options = { fetcher: this.fetcher };
    const page = await acquirePublicDocument(source.canonicalUrl, options);
    const feeds = detectFeedLinks(page.originalContent, page.finalUrl).slice(0, 2);
    const entries: FeedEntry[] = [];
    for (const url of [...feeds, new URL("/sitemap.xml", source.canonicalUrl).toString()]) {
      const parsed = await acquirePublicDocument(url, options).then((document) => parseFeed(document.originalContent, url)).catch(() => null);
      if (parsed?.kind === "sitemap_index") {
        for (const child of parsed.entries.slice(0, 3)) {
          const nested = await acquirePublicDocument(child.url, options).then((document) => parseFeed(document.originalContent, child.url)).catch(() => null);
          entries.push(...nested?.entries ?? []);
        }
      } else if (parsed) entries.push(...parsed.entries);
      if (entries.length) break;
    }
    return selectBackfillEntries(entries, {
      sourceUrl: source.canonicalUrl,
      storedUrls: await this.repository.storedEvidenceUrls(source.companyId),
      now: this.now(),
    });
  }

  private async backfillSourceOf(sourceId: string) {
    const source = await this.repository.getSource(sourceId);
    if (!source) throw new CiValidationError("Source not found.", "SOURCE_NOT_FOUND", 404);
    if (source.companyStatus === "archived") throw new CiValidationError("Archived-company sources are read-only.", "ARCHIVED_SOURCE_SUSPENDED", 409);
    return source;
  }

  async previewBackfill(sourceId: string) {
    const { total, pages } = await this.backfillEntries(await this.backfillSourceOf(sourceId));
    return { total, batch: pages.length };
  }

  /** Read the saved outcome of one Backfill request without fetching or spending a capture credit. */
  async backfillResult(sourceId: string, requestId: string): Promise<BackfillOutcome> {
    const operation = await this.repository.getOperationByCorrelationKey(`source-backfill:${requestId}:${sourceId}`);
    if (!operation || operation.sourceId !== sourceId || operation.operationType !== "source_backfill") {
      return { status: "not_started", operationId: null, captured: 0, failed: 0, message: "No saved backfill was found for this request." };
    }
    const captured = operation.completedUnits;
    const failed = Math.max(0, (operation.totalUnits ?? captured) - captured);
    const base = { operationId: operation.id, captured, failed, message: operation.message };
    if (operation.state === "queued" || operation.state === "running") {
      const stale = this.now().getTime() - Date.parse(operation.heartbeatAt ?? operation.createdAt) >= 15 * 60_000;
      return stale ? { ...base, status: "stale", message: "This backfill stopped reporting progress. Pages already added are kept; check the file list before running it again." } : { ...base, status: "running" };
    }
    if (operation.state === "succeeded") return { ...base, status: "succeeded" };
    if (operation.state === "partially_succeeded") return { ...base, status: "partial" };
    return { ...base, status: "failed" };
  }

  /** Publication dates come from the feed or sitemap; a page's retrieval date never stands in for one. */
  async runBackfill(sourceId: string, options: { requestId?: string } = {}): Promise<{ total: number; captured: number; failed: number; operationId?: string } | BackfillOutcome> {
    const source = await this.backfillSourceOf(sourceId);
    let operationId: string | undefined;
    if (options.requestId) {
      operationId = this.id();
      const operation = await this.beginOperation({
        id: operationId, operationType: "source_backfill", companyId: source.companyId, sourceId,
        correlationKey: `source-backfill:${options.requestId}:${sourceId}`, stage: "backfill",
        message: "Backfill is capturing dated pages from the feed or sitemap.", resultRoute: "/dataset?tab=files",
      });
      // The unique correlation key makes a replayed or simultaneous request share one run.
      if (operation.id !== operationId) return this.backfillResult(sourceId, options.requestId);
      const startedAt = this.now().toISOString();
      await this.repository.updateOperation(operationId, { state: "running", stage: "backfill", startedAt, heartbeatAt: startedAt });
    }
    let total = 0;
    let pages: Awaited<ReturnType<CompetitiveIntelligenceService["backfillEntries"]>>["pages"] = [];
    try {
      ({ total, pages } = await this.backfillEntries(source));
    } catch (error) {
      if (operationId) {
        const completedAt = this.now().toISOString();
        await this.repository.updateOperation(operationId, { state: "failed", stage: "failed", message: "The feed or sitemap could not be read. Nothing was added.", safeErrorCode: error instanceof CiValidationError ? error.code : "BACKFILL_FAILED", retryable: true, completedAt, heartbeatAt: completedAt }).catch(() => undefined);
      }
      throw error;
    }
    let captured = 0;
    let failed = 0;
    for (const entry of pages) {
      try {
        const acquired = await acquirePublicDocument(entry.url, { fetcher: this.fetcher });
        await this.persistAndProcessEvidence({
          id: this.id(),
          companyId: source.companyId,
          sourceId: null,
          versionNumber: 1,
          previousEvidenceId: null,
          duplicateOfId: await this.repository.findEvidenceByHash(source.companyId, acquired.normalizedHash, source.id),
          originalUrl: acquired.requestedUrl,
          canonicalUrl: acquired.finalUrl,
          title: acquired.title,
          author: null,
          language: acquired.language,
          mediaType: acquired.contentType?.split(";")[0] ?? "text/html",
          publishedAt: entry.publishedAt,
          retrievedAt: this.now().toISOString(),
          originalContent: acquired.originalContent,
          normalizedContent: acquired.normalizedContent,
          originalHash: acquired.originalHash,
          normalizedHash: acquired.normalizedHash,
          isOfficialSource: source.isOfficialSource,
          metadata: { acquisition: "backfill", backfill_source_id: source.id, transport: acquired.transport, provider_credits: acquired.providerCredits },
        });
        captured += 1;
      } catch {
        failed += 1;
      }
    }
    if (operationId) {
      const completedAt = this.now().toISOString();
      await this.repository.updateOperation(operationId, {
        state: failed ? "partially_succeeded" : "succeeded", stage: "completed", completedUnits: captured, totalUnits: captured + failed,
        message: `${captured} ${captured === 1 ? "page" : "pages"} added${failed ? `, ${failed} could not be read` : ""}.`,
        completedAt, heartbeatAt: completedAt,
      });
    }
    return { total, captured, failed, ...(operationId ? { operationId } : {}) };
  }

  /** Fetches one page found on a listing and stores it as its own evidence page. Throws when it cannot be read. */
  private async storeListingItem(
    source: CiSource,
    entry: { url: string; title: string; publishedAt: string | null },
    discoveredBy: "listing" | "page_list_diff" = "listing",
  ) {
    const acquired = await acquirePublicDocument(entry.url, { fetcher: this.fetcher });
    await this.persistAndProcessEvidence({
      id: this.id(),
      companyId: source.companyId,
      sourceId: null,
      versionNumber: 1,
      previousEvidenceId: null,
      duplicateOfId: await this.repository.findEvidenceByHash(source.companyId, acquired.normalizedHash, source.id),
      originalUrl: acquired.requestedUrl,
      canonicalUrl: acquired.finalUrl,
      title: acquired.title || entry.title,
      author: null,
      language: acquired.language,
      mediaType: acquired.contentType?.split(";")[0] ?? "text/html",
      publishedAt: entry.publishedAt,
      retrievedAt: this.now().toISOString(),
      originalContent: acquired.originalContent,
      normalizedContent: acquired.normalizedContent,
      originalHash: acquired.originalHash,
      normalizedHash: acquired.normalizedHash,
      isOfficialSource: source.isOfficialSource,
      metadata: { acquisition: "listing_item", listing_source_id: source.id, discovered_by: discoveredBy, transport: acquired.transport, provider_credits: acquired.providerCredits },
    });
  }

  /**
   * After a scan stored a changed listing page: fetch the pages that appeared on it (a few per scan)
   * and, for any that cannot be read, raise one plain request to import that page by hand. Best effort:
   * never fails the scan. A request is closed once the page is stored.
   */
  private async followNewListingPages(source: CiSource) {
    if (source.monitoringState !== "monitor") return;
    const prefix = `new_page|${source.id}|`;
    const change = await this.pageListChange(source.id);
    const stored = new Set<string>();
    for (const url of await this.repository.storedEvidenceUrls(source.companyId)) { const comparable = comparableUrl(url); if (comparable) stored.add(comparable); }
    // Close import requests for pages that are stored now (imported by hand, or found another way).
    for (const issue of await this.repository.openIssueIdsByFingerprintPrefix(prefix)) {
      const url = comparableUrl(issue.fingerprint.slice(prefix.length));
      if (!url || !stored.has(url)) continue;
      await this.repository.resolveOperationalIssue({
        issueId: issue.id, signalId: this.id(), operationId: null, replacementOperationId: null, chosenAction: "page_stored",
        outcome: "resolved", userReason: "The page is stored now.", pipelineVersion: CI_PIPELINE_VERSION,
        createdAt: this.now().toISOString(), terminal: true,
      });
    }
    if (!change.comparable) return;
    const fresh = change.added.filter((page) => !stored.has(page.url)).slice(0, NEW_PAGES_PER_SCAN);
    for (const page of fresh) {
      try {
        await this.storeListingItem(source, { url: page.url, title: page.title, publishedAt: null }, "page_list_diff");
      } catch (error) {
        const code = error instanceof SourceAcquisitionError && isBlockedFailure(error.code, error.httpStatus) ? "NEW_PAGE_BLOCKED" : "NEW_PAGE_UNREADABLE";
        const occurredAt = this.now().toISOString();
        await this.repository.recordOperationalIssue({
          id: this.id(),
          eventId: this.id(),
          fingerprint: `${prefix}${page.url}`,
          issueType: "source",
          companyId: source.companyId,
          stage: "new_page",
          safeErrorCode: code,
          preservedWork: "The page list and every earlier capture are stored.",
          failedWork: `A new page appeared on "${source.label}" but we could not read it: ${page.title || page.url} (${page.url}).`,
          retryability: "Not retried automatically. Open the page in your browser and import it; the request closes by itself once the page is stored.",
          primaryAction: "Import this page",
          primaryActionRoute: NEW_PAGE_IMPORT_ROUTE,
          alternativeActions: [{ label: "Open the page", route: page.url }],
          canonicalUrl: page.url,
          safeDetails: { page_url: page.url, listing_source_id: source.id },
          pipelineVersion: CI_PIPELINE_VERSION,
          occurredAt,
        });
      }
    }
  }

  /** Items on a source's latest listing capture whose pages are not stored yet. */
  private async listingItemsOf(source: CiSource) {
    const latest = await this.repository.latestEvidenceForSource(source.id);
    if (!latest) return { reason: "This source has no captured page yet." as const };
    const structure = await this.repository.pageStructures.get(latest.id);
    if (!structure) return { reason: "The latest capture has no stored structure yet." as const };
    const pageType = PAGE_TYPES.find((type) => type === structure.page_type) ?? null;
    if (pageType && !isListingType(pageType)) return { reason: `The latest capture is a ${pageType.replace(/_/g, " ")}, not a listing.` as const };
    const items = await this.repository.pageStructures.items(latest.id);
    if (!items.length) return { reason: "No repeated items were found on the latest capture." as const };
    return {
      selection: selectListingItems(items, {
        listingUrl: typeof structure.canonical_url === "string" && structure.canonical_url ? structure.canonical_url : source.canonicalUrl,
        storedUrls: await this.repository.storedEvidenceUrls(source.companyId),
        now: this.now(),
      }),
      itemCount: items.length,
    };
  }

  /**
   * What appeared or disappeared on a source's page between its last two stored captures. A scan
   * that finds the page unchanged stores no new version, so "no new pages" also means "no change".
   */
  async pageListChange(sourceId: string) {
    const source = await this.repository.getSource(sourceId);
    if (!source) throw new CiValidationError("Source not found.", "SOURCE_NOT_FOUND", 404);
    const [latest, previous] = await this.repository.recentEvidenceForSource(sourceId, 2);
    if (!latest) return { comparable: false as const, reason: "This source has no captured page yet." };
    if (!previous) return { comparable: false as const, reason: "Only one capture is stored, so there is nothing to compare yet." };
    const structures = this.repository.pageStructures;
    const [latestStructure, previousStructure] = await Promise.all([structures.get(latest.id), structures.get(previous.id)]);
    if (!latestStructure || !previousStructure) return { comparable: false as const, reason: "A capture has no stored page structure yet." };
    const listedOf = async (evidenceId: string) => {
      const items = await structures.items(evidenceId);
      if (items.length) return { basis: "items" as const, pages: items.filter((item) => item.url).map((item) => ({ url: item.url as string, title: item.title, dateIso: item.dateIso })) };
      const links = await structures.sameSiteLinks(evidenceId);
      return { basis: "links" as const, pages: links.map((link) => ({ url: link.href, title: link.text })) };
    };
    const [next, before] = await Promise.all([listedOf(latest.id), listedOf(previous.id)]);
    if (!next.pages.length && !before.pages.length) return { comparable: false as const, reason: "No listed pages or links were found on either capture." };
    const listingUrl = typeof latestStructure.canonical_url === "string" && latestStructure.canonical_url ? latestStructure.canonical_url : source.canonicalUrl;
    const diff = diffPageLists({
      previous: before.pages, next: next.pages, basis: next.basis, listingUrl,
      storedUrls: await this.repository.storedEvidenceUrls(source.companyId),
    });
    return {
      comparable: true as const,
      latest: { evidenceId: latest.id, retrievedAt: latest.retrievedAt },
      previous: { evidenceId: previous.id, retrievedAt: previous.retrievedAt },
      ...diff,
    };
  }

  async previewListingItems(sourceId: string) {
    const found = await this.listingItemsOf(await this.backfillSourceOf(sourceId));
    if ("reason" in found) return { items: 0, unseen: 0, batch: [], reason: found.reason };
    return { items: found.itemCount, unseen: found.selection.total, batch: found.selection.pages, skipped: found.selection.skipped };
  }

  /** Fetches one batch of unseen listing items. Each is stored as its own evidence page, dated only when the listing states a day. */
  async collectListingItems(sourceId: string) {
    const source = await this.backfillSourceOf(sourceId);
    const found = await this.listingItemsOf(source);
    if ("reason" in found) return { unseen: 0, captured: 0, failed: 0, reason: found.reason };
    let captured = 0;
    let failed = 0;
    for (const entry of found.selection.pages) {
      try {
        await this.storeListingItem(source, entry);
        captured += 1;
      } catch {
        failed += 1;
      }
    }
    return { unseen: found.selection.total, captured, failed, remaining: Math.max(0, found.selection.total - captured - failed) };
  }

  async analyzeEvidence(evidenceId: string, options: { signal?: AbortSignal } = {}) {
    const evidence = await this.repository.getEvidence(evidenceId);
    if (!evidence || evidence.archivedAt) {
      throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
    }
    const errorReason = looksLikeErrorPage({ title: evidence.title, text: evidence.normalizedContent, labels: await this.repository.evidenceLabels(evidenceId) });
    if (errorReason) throw new CiValidationError(`${errorReason} Check the page, then use "Mark as usable" if it is real content.`, "EVIDENCE_LOOKS_LIKE_ERROR_PAGE", 409);
    const operation = await this.beginOperation({
      operationType: "evidence_analysis",
      companyId: evidence.companyId,
      evidenceId,
      stage: "queued",
      message: "Evidence analysis is queued in this request.",
      resultRoute: `/competitive-intelligence/evidence/${evidenceId}`,
    });
    const startedAt = this.now().toISOString();
    await this.repository.updateOperation(operation.id, {
      state: "running",
      stage: "evidence_analysis",
      totalUnits: 3,
      completedUnits: 1,
      message: "Deterministic processing completed; AI analysis is running.",
      startedAt,
      heartbeatAt: startedAt,
    });
    try {
      // A person can stop the run: stop waiting, record it as stopped (not as a failure) and raise no issue.
      const stopped = Symbol("stopped");
      const running = processEvidence(evidenceId, {
        repository: this.repository,
        router: this.router,
        now: this.now,
        id: this.id,
      });
      const outcome = await Promise.race([
        running,
        new Promise<typeof stopped>((resolve) => {
          if (options.signal?.aborted) resolve(stopped);
          else options.signal?.addEventListener("abort", () => resolve(stopped), { once: true });
        }),
      ]);
      if (outcome === stopped) {
        running.catch(() => undefined);
        const stoppedAt = this.now().toISOString();
        await this.repository.updateOperation(operation.id, {
          state: "stale",
          stage: "stopped_by_user",
          message: "You stopped this analysis. The evidence is unchanged; run it again whenever you like.",
          retryable: true,
          completedAt: stoppedAt,
          heartbeatAt: stoppedAt,
        });
        return { status: "stopped" as const, operationId: operation.id };
      }
      const result = outcome;
      const completedAt = this.now().toISOString();
      await this.repository.updateOperation(operation.id, {
        analysisId: result.analysisId,
        state: result.status === "completed" ? "succeeded" : "unresolved",
        stage: result.status === "completed" ? "ranking_completed" : "analysis_unresolved",
        completedUnits: result.status === "completed" ? 3 : 2,
        totalUnits: 3,
        message:
          result.status === "completed"
            ? result.insightIds.length
              ? `${result.insightIds.length} evidence-backed insight${result.insightIds.length === 1 ? "" : "s"} created.`
              : "Analysis completed honestly with no relevant insights."
            : `Immutable evidence remains safe; ${result.unresolvedReason}`,
        safeErrorCode:
          result.status === "unresolved" ? result.failureCode : null,
        retryable: result.status === "unresolved",
        attemptCount: result.attemptCount,
        completedAt,
        heartbeatAt: completedAt,
        resultRoute:
          result.insightIds.length === 1
            ? `/competitive-intelligence/insights/${result.insightIds[0]}`
            : `/competitive-intelligence/evidence/${evidenceId}`,
      });
      if (result.status === "unresolved") {
        await this.repository.recordOperationalIssue({
          id: this.id(),
          eventId: this.id(),
          fingerprint: `analysis|${evidenceId}|evidence_analysis|${result.failureCode}`,
          issueType: "analysis",
          companyId: evidence.companyId,
          evidenceId,
          analysisId: result.analysisId,
          stage: "evidence_analysis",
          safeErrorCode: result.failureCode,
          preservedWork: "The selected immutable evidence and deterministic classifications remain available.",
          failedWork: "AI analysis did not produce an acceptable evidence-grounded result.",
          retryability: "Safe to retry analysis without recollecting evidence.",
          primaryAction: "Retry analysis",
          primaryActionRoute: `/competitive-intelligence/evidence/${evidenceId}`,
          alternativeActions: [
            { label: "Inspect attempts", route: `/competitive-intelligence/issues?category=analysis&evidence=${evidenceId}` },
            { label: "Acknowledge insufficiency", action: "acknowledge_insufficient" },
          ],
          operationId: operation.id,
          canonicalUrl: evidence.canonicalUrl,
          safeDetails: { analysis_id: result.analysisId, attempt_count: result.attemptCount },
          pipelineVersion: CI_PIPELINE_VERSION,
          policyVersion: result.policyVersion,
          occurredAt: completedAt,
        });
      } else {
        await this.resolveRecoveredIssues(
          operation.id,
          { issueTypes: ["analysis"], evidenceId },
          "retry_analysis",
          "A linked analysis completed without recollecting evidence.",
        );
      }
      return { ...result, operationId: operation.id };
    } catch (error) {
      await this.failOperation(
        operation.id,
        error,
        "EVIDENCE_ANALYSIS_FAILED",
        "Evidence remains safe, but analysis stopped before it could be recorded.",
      );
      throw error;
    }
  }

  async generateBrief(companyId: string) {
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    if (company.status === "archived") {
      throw new CiValidationError("Archived companies are read-only. Restore the company before composing a new briefing.", "COMPANY_ARCHIVED", 409);
    }
    const operation = await this.beginOperation({
      operationType: "brief_generation",
      companyId,
      stage: "queued",
      message: "Brief generation is queued in this request.",
      resultRoute: `/competitive-intelligence/companies/${companyId}`,
    });
    const startedAt = this.now().toISOString();
    await this.repository.updateOperation(operation.id, {
      state: "running",
      stage: "brief_composition",
      completedUnits: 1,
      totalUnits: 2,
      message: "Composing a versioned brief from active evidence and insights.",
      startedAt,
      heartbeatAt: startedAt,
    });
    try {
      const result = await this.performGenerateBrief(companyId);
      const completedAt = this.now().toISOString();
      await this.repository.updateOperation(operation.id, {
        state: "succeeded",
        stage: "completed",
        completedUnits: 2,
        briefId: result.briefId,
        message:
          result.readiness === "ready"
            ? `Competitive brief version ${result.version} is ready.`
            : `Brief version ${result.version} records that more current evidence and analysis are required.`,
        completedAt,
        heartbeatAt: completedAt,
        resultRoute: `/competitive-intelligence/briefs/${result.briefId}`,
      });
      return { ...result, operationId: operation.id };
    } catch (error) {
      await this.failOperation(
        operation.id,
        error,
        "BRIEF_GENERATION_FAILED",
        "Brief generation failed without changing source evidence.",
      );
      throw error;
    }
  }

  private async performGenerateBrief(companyId: string) {
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    const [insights, evidence, signals] = await Promise.all([
      this.repository.listInsights({ companyId, limit: 12 }),
      this.repository.listEvidence({ companyId, limit: 20 }),
      this.repository.signals?.listSignals({ companyId, limit: 5 }).catch(() => []) ?? [],
    ]);
    const generatedAt = this.now().toISOString();
    const governance = company.category === "industry_governance";
    const readiness = assessBriefReadiness(evidence, [...insights, ...signals], this.now(), company.category);
    const sources = evidence
      .filter((item) => item.originalUrl)
      .map((item) =>
        `- [${item.title}](${item.originalUrl}) — evidence \`${item.id}\`, ` +
        `${item.publishedAt ? `published ${item.publishedAt}` : `retrieved ${item.retrievedAt}`}`,
      );
    const topInsights = insights.slice(0, 5);
    const content = readiness.status === "insufficient"
      ? buildInsufficientBrief({
          companyName: company.name,
          generatedAt,
          evidenceIds: evidence.map((item) => item.id),
          readiness,
        })
      : [
      `# ${company.name} competitive brief`,
      "",
      `Generated ${generatedAt}. Evidence and analysis remain versioned in PMM OS.`,
      "",
      "## Company snapshot",
      "",
      company.notes || `${company.name} is monitored through ${evidence.length} captured evidence version${evidence.length === 1 ? "" : "s"}.`,
      "",
      "## What changed",
      "",
      ...(topInsights.length || signals.length
        ? [
            ...topInsights.map((insight) => `- **${insight.title}** — ${insight.summary}`),
            ...signals.map((signal) => `- ${signal.statement}${isAutoFiled(signal) ? " (AI, unreviewed)" : ""}`),
          ]
        : ["- No completed, evidence-backed AI insights are available yet."]),
      "",
      "## Why it matters",
      "",
      ...(topInsights.flatMap((insight) => insight.implications).slice(0, 6).map((item) => `- ${item}`).length
        ? topInsights.flatMap((insight) => insight.implications).slice(0, 6).map((item) => `- ${item}`)
        : ["- Analysis is pending or unresolved; review the captured evidence before acting."]),
      "",
      governance ? "## Compliance risks" : "## Risks and opportunities",
      "",
      ...topInsights.flatMap((insight) => [
        ...insight.risks.map((risk) => `- Risk: ${risk}`),
        ...(governance ? [] : insight.opportunities.map((opportunity) => `- Opportunity: ${opportunity}`)),
      ]).slice(0, 8),
      ...(topInsights.length ? [] : [governance ? "- No ranked compliance risks are available yet." : "- No ranked risks or opportunities are available yet."]),
      "",
      "## Recommended follow-up",
      "",
      ...(topInsights.flatMap((insight) => insight.recommendedActions).slice(0, 6).map((item) => `- ${item}`).length
        ? topInsights.flatMap((insight) => insight.recommendedActions).slice(0, 6).map((item) => `- ${item}`)
        : ["- Resolve or run AI analysis for the latest evidence."]),
      "",
      "## Sources",
      "",
      ...(sources.length ? sources : ["- No source URLs are available."]),
      "",
      "## Provenance",
      "",
      `- Active insights used: ${topInsights.map((item) => item.id).join(", ") || "none"}`,
      `- Evidence versions used: ${evidence.map((item) => item.id).join(", ") || "none"}`,
      "- Brief composition: deterministic PMM OS template v1.0.0",
        ].join("\n");
    const version = await this.repository.nextBriefVersion(companyId);
    const supersedesId = await this.repository.latestBrief(companyId);
    const briefId = this.id();
    await this.repository.insertBrief({
      id: briefId,
      companyId,
      title:
        readiness.status === "ready"
          ? `${company.name} competitive brief`
          : `${company.name} competitive brief — not ready`,
      contentMarkdown: content,
      version,
      supersedesId,
      generatedAt,
      evidenceIds: evidence.map((item) => item.id),
      readiness,
    });
    return { briefId, version, readiness: readiness.status };
  }

  async submitInsightFeedback(
    insightId: string,
    input: { helpful: boolean; comment?: string },
  ) {
    const insight = await this.repository.getInsight(insightId);
    if (!insight) {
      throw new CiValidationError("Insight not found.", "INSIGHT_NOT_FOUND", 404);
    }
    const comment =
      boundedText(input.comment, "Feedback comment", { max: 1_000 }) || null;
    const context = await this.repository.getAnalysisFeedbackContext(insightId);
    const outcome = input.helpful ? "accepted" : "rejected";
    await this.repository.addFeedback({
      id: this.id(),
      entityType: "insight",
      entityId: insightId,
      taskId: context?.taskId ?? null,
      outcome,
      helpful: input.helpful,
      comment,
      createdAt: this.now().toISOString(),
    });
    await this.repository.updateInsightFeedbackScore(
      insightId,
      input.helpful ? 65 : 35,
    );
    let routerFeedback = "not_available";
    if (context?.taskId && context.feedbackToken) {
      try {
        await (this.router ?? getServerAiRouter()).submitFeedback({
          taskId: context.taskId,
          feedbackToken: context.feedbackToken,
          moduleId: "competitor-intelligence",
          outcome,
          scores: { usefulness: input.helpful ? 5 : 1 },
          reasonCodes: input.helpful ? [] : ["not_actionable"],
          comments: comment ?? undefined,
          metadata: { insight_id: insightId },
        });
        routerFeedback = "submitted";
      } catch {
        routerFeedback = "failed";
      }
    }
    return { stored: true, routerFeedback };
  }

  async setInsightStatus(insightId: string, status: "active" | "dismissed") {
    if (!await this.repository.getInsight(insightId)) {
      throw new CiValidationError("Insight not found.", "INSIGHT_NOT_FOUND", 404);
    }
    await this.repository.updateInsightStatus(insightId, status);
  }

  async correctEvidenceClassifications(evidenceId: string, slugs: string[]) {
    if (!await this.repository.getEvidence(evidenceId)) {
      throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
    }
    const allowed = new Set(CI_TAXONOMY.map(([slug]) => slug));
    const selected = [...new Set(slugs)].filter((slug) => allowed.has(slug as never));
    if (selected.length !== [...new Set(slugs)].length) {
      throw new CiValidationError(
        "Every classification must use the controlled taxonomy.",
        "INVALID_TAXONOMY_TERM",
      );
    }
    await this.repository.correctClassifications(
      evidenceId,
      selected,
      this.id,
      this.now().toISOString(),
    );
    await this.repository.addFeedback({
      id: this.id(),
      entityType: "evidence_classification",
      entityId: evidenceId,
      taskId: null,
      outcome: "corrected",
      helpful: null,
      comment: `Active taxonomy: ${selected.join(", ") || "none"}`,
      createdAt: this.now().toISOString(),
    });
  }

  /**
   * Buying-stage correction. Replaces the stage classification only; the evidence, the
   * stored deterministic prior and the stored AI result are untouched, and the decision is
   * recorded as feedback with the policy versions in force. null clears the stage.
   */
  async correctEvidenceStage(evidenceId: string, slug: string | null, reason?: string | null) {
    const evidence = await this.repository.getEvidence(evidenceId);
    if (!evidence) {
      throw new CiValidationError("Evidence not found.", "EVIDENCE_NOT_FOUND", 404);
    }
    if (slug !== null && !isBuyingStageSlug(slug)) {
      throw new CiValidationError("The buying stage must be one of the controlled stages.", "INVALID_BUYING_STAGE");
    }
    const before = await this.repository.signals.getEvidenceStageView(evidenceId);
    await this.repository.signals.correctBuyingStage(evidenceId, slug, this.id, this.now().toISOString());
    const url = evidence.canonicalUrl ?? evidence.originalUrl;
    let sourceClass: string | null = null;
    try {
      sourceClass = url ? classifyDiscoverySource(url).sourceClass : null;
    } catch {
      sourceClass = null;
    }
    await recordDecision(this.repository, {
      entityType: "evidence_stage",
      entityId: evidenceId,
      decision: "correct",
      reason: reason ? boundedText(reason, "Correction reason", { max: 500 }) || null : null,
      policyVersions: { stagePolicy: CI_STAGE_POLICY_VERSION },
      pattern: {
        sourceClass,
        host: url ? safeHost(url) : null,
        stage: slug,
        fromStage: before?.currentSlug ?? null,
        priorSlug: before?.priorSlug ?? null,
        priorRule: before?.priorRule ?? null,
        aiSlug: before?.aiSlug ?? null,
        agreement: before?.agreement ?? null,
      },
    }, { id: this.id, now: this.now });
  }

  /** Saved as an annotation under the question's key, so extraction reads it and it isn't asked again. */
  async answerQuestion(key: string, question: string, answer: string) {
    const companyId = questionCompanyId(key);
    if (!companyId || !(await this.repository.getCompany(companyId))) {
      throw new CiValidationError("This question is no longer available.", "RECORD_NOT_FOUND", 404);
    }
    const asked = boundedText(question, "Question", { required: true, max: 600 });
    const value = boundedText(answer, "Answer", { required: true, max: 1_200 });
    await this.repository.addAnnotation({
      id: this.id(),
      entityType: ANSWER_ENTITY_TYPE,
      entityId: key,
      body: `Asked: ${asked} Answer from the user: ${value}`,
      createdAt: this.now().toISOString(),
    });
  }

  async addAnnotation(
    entityType: "evidence" | "insight",
    entityId: string,
    body: string,
  ) {
    const value = boundedText(body, "Annotation", { required: true, max: 2_000 });
    const exists =
      entityType === "evidence"
        ? await this.repository.getEvidence(entityId)
        : await this.repository.getInsight(entityId);
    if (!exists) {
      throw new CiValidationError("Record not found.", "RECORD_NOT_FOUND", 404);
    }
    await this.repository.addAnnotation({
      id: this.id(),
      entityType,
      entityId,
      body: value,
      createdAt: this.now().toISOString(),
    });
  }
}

const serviceCache = new Map<string, CompetitiveIntelligenceService>();

export function getCompetitiveIntelligenceService() {
  return perWorkspace(serviceCache, () => new CompetitiveIntelligenceService());
}
