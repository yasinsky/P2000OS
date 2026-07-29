import { classifyEvidenceText, normalizeEvidenceText, sha256 } from "./content";
import {
  acquirePublicDocument,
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
  resolveCompanyProfileReview,
  runCompanyProfileScan,
} from "./profile-scan";
import type { AiReasoningRouter } from "../ai-routing/router";
import { getServerAiRouter } from "../ai-routing/service";
import {
  CI_PIPELINE_VERSION,
  CI_TAXONOMY,
  type CiCompany,
  type CiProfileScanTrigger,
  type CiSource,
  CiValidationError,
} from "./types";
import {
  boundedText,
  companyProfile,
  hasCompanyProfileInput,
  nextUpdatedAt,
  normalizeCompanyProfile,
  normalizePublicUrl,
  prepareCompanyProfileUpdate,
  slugifyCompany,
} from "./validation";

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

  async createCompany(input: Record<string, unknown>) {
    const profile = normalizeCompanyProfile(input);
    const now = this.now().toISOString();
    const company: CiCompany = {
      id: this.id(),
      ...profile,
      slug: slugifyCompany(profile.name),
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    return this.repository.createCompany(company);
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

  async scanCompanyProfile(
    companyId: string,
    trigger: CiProfileScanTrigger,
  ) {
    if (trigger !== "initial" && trigger !== "manual" && trigger !== "bulk") {
      throw new CiValidationError(
        "Profile scan trigger must be initial, manual, or bulk.",
        "INVALID_PROFILE_SCAN_TRIGGER",
      );
    }
    return runCompanyProfileScan(companyId, trigger, {
      repository: this.repository,
      fetcher: this.fetcher,
      router: this.router,
      now: this.now,
      id: this.id,
    });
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
    if (company.updatedAt !== scan.companyUpdatedAt) {
      throw new CiValidationError(
        "The company changed after this scan. Review the suggestions against the latest profile.",
        "COMPANY_SCAN_REVIEW_CONFLICT",
        409,
      );
    }
    const {
      after,
      decisions,
      accepted,
      edited,
      reviewOutcome,
    } = resolveCompanyProfileReview(
      companyProfile(company),
      scan.suggestions,
      input.decisions,
    );
    const updatedAt = nextUpdatedAt(this.now(), scan.companyUpdatedAt);
    await this.repository.applyCompanyProfileReview({
      companyId,
      scanId,
      expectedUpdatedAt: scan.companyUpdatedAt,
      updatedAt,
      revisionId: this.id(),
      before: companyProfile(company),
      after,
      slug: slugifyCompany(after.name),
      reviewOutcome,
      decisions,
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
            rejected_count: decisions.length - accepted,
          },
        });
        routerFeedback = "submitted";
      } catch {
        routerFeedback = "failed";
      }
    }
    return { updated: true, reviewOutcome, routerFeedback };
  }

  async createSource(companyId: string, input: Record<string, unknown>) {
    if (!await this.repository.getCompany(companyId)) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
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
      cadenceHours: cadence,
      etag: null,
      lastModified: null,
      lastCheckedAt: null,
      nextDueAt: now,
      latestStatus: "not_checked",
      createdAt: now,
      updatedAt: now,
    };
    return this.repository.createSource(source);
  }

  private async persistAndProcessEvidence(input: EvidenceInsert) {
    await this.repository.insertEvidence(input);
    const classifications = classifyEvidenceText(input.normalizedContent);
    await this.repository.replaceDeterministicClassifications(
      input.id,
      classifications,
      this.id,
    );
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

  async capturePlainText(input: Record<string, unknown>) {
    const companyId = boundedText(input.companyId, "Company", { required: true });
    if (!await this.repository.getCompany(companyId)) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    const originalContent = boundedText(input.content, "Evidence text", {
      required: true,
      max: 1_000_000,
    });
    const normalizedContent = normalizeEvidenceText(originalContent);
    const normalizedHash = await sha256(normalizedContent);
    const originalUrl = boundedText(input.originalUrl, "Original URL", { max: 2_000 });
    const duplicateOfId = await this.repository.findEvidenceByHash(normalizedHash);
    const now = this.now().toISOString();
    const evidenceId = await this.persistAndProcessEvidence({
      id: this.id(),
      companyId,
      sourceId: null,
      versionNumber: 1,
      previousEvidenceId: null,
      duplicateOfId,
      originalUrl: originalUrl ? normalizePublicUrl(originalUrl) : null,
      canonicalUrl: originalUrl ? normalizePublicUrl(originalUrl) : null,
      title: boundedText(input.title, "Title", { required: true, max: 300 }),
      author: boundedText(input.author, "Author", { max: 200 }) || null,
      language: boundedText(input.language, "Language", { max: 30 }) || null,
      mediaType: "text/plain",
      publishedAt: boundedText(input.publishedAt, "Publication date", { max: 40 }) || null,
      retrievedAt: now,
      originalContent,
      normalizedContent,
      originalHash: await sha256(originalContent),
      normalizedHash,
      metadata: { acquisition: "user_submitted_text" },
    });
    return { evidenceId, duplicateOfId };
  }

  async scanSource(sourceId: string) {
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
    const nextDueAt = new Date(
      this.now().getTime() + source.cadenceHours * 3_600_000,
    ).toISOString();
    try {
      const acquired = await acquirePublicDocument(source.canonicalUrl, {
        fetcher: this.fetcher,
        etag: source.etag,
        lastModified: source.lastModified,
      });
      const latest = await this.repository.latestEvidenceForSource(source.id);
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
        metadata: {
          acquisition: "public_source",
          http_status: acquired.httpStatus,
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

  async scanDueSources(limit = 10) {
    const safeLimit = Math.min(25, Math.max(1, limit));
    const sources = await this.repository.listDueSources(
      this.now().toISOString(),
      safeLimit,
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

  async analyzeEvidence(evidenceId: string) {
    return processEvidence(evidenceId, {
      repository: this.repository,
      router: this.router,
      now: this.now,
      id: this.id,
    });
  }

  async generateBrief(companyId: string) {
    const company = await this.repository.getCompany(companyId);
    if (!company) {
      throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
    }
    const [insights, evidence] = await Promise.all([
      this.repository.listInsights({ companyId, limit: 12 }),
      this.repository.listEvidence({ companyId, limit: 20 }),
    ]);
    const generatedAt = this.now().toISOString();
    const sources = evidence
      .filter((item) => item.originalUrl)
      .map((item) =>
        `- [${item.title}](${item.originalUrl}) — evidence \`${item.id}\`, ` +
        `${item.publishedAt ? `published ${item.publishedAt}` : `retrieved ${item.retrievedAt}`}`,
      );
    const topInsights = insights.slice(0, 5);
    const content = [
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
      ...(topInsights.length
        ? topInsights.map((insight) => `- **${insight.title}** — ${insight.summary}`)
        : ["- No completed, evidence-backed AI insights are available yet."]),
      "",
      "## Why it matters",
      "",
      ...(topInsights.flatMap((insight) => insight.implications).slice(0, 6).map((item) => `- ${item}`).length
        ? topInsights.flatMap((insight) => insight.implications).slice(0, 6).map((item) => `- ${item}`)
        : ["- Analysis is pending or unresolved; review the captured evidence before acting."]),
      "",
      "## Risks and opportunities",
      "",
      ...topInsights.flatMap((insight) => [
        ...insight.risks.map((risk) => `- Risk: ${risk}`),
        ...insight.opportunities.map((opportunity) => `- Opportunity: ${opportunity}`),
      ]).slice(0, 8),
      ...(topInsights.length ? [] : ["- No ranked risks or opportunities are available yet."]),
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
      title: `${company.name} competitive brief`,
      contentMarkdown: content,
      version,
      supersedesId,
      generatedAt,
      evidenceIds: evidence.map((item) => item.id),
    });
    return { briefId, version };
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

let service: CompetitiveIntelligenceService | undefined;

export function getCompetitiveIntelligenceService() {
  service ??= new CompetitiveIntelligenceService();
  return service;
}
