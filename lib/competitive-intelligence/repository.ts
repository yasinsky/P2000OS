import { env } from "cloudflare:workers";
import type {
  CiAnalysisOutput,
  CiBrief,
  CiCompany,
  CiCompanyFieldSuggestion,
  CiCompanyProfile,
  CiCompanyProfileRevision,
  CiCompanyProfileScan,
  CiEvidenceDetail,
  CiEvidenceSummary,
  CiInsight,
  CiSource,
} from "./types";
import { CiValidationError } from "./types";

type Row = Record<string, unknown>;

function text(value: unknown) {
  return value == null ? null : String(value);
}

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mapCompany(row: Row): CiCompany {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    legalEntities: json<string[]>(row.legalEntitiesJson, []),
    websiteUrl: text(row.websiteUrl),
    productUrls: json<string[]>(row.productUrlsJson, []),
    socialUrls: json<string[]>(row.socialUrlsJson, []),
    notes: text(row.notes),
    status: String(row.status) as CiCompany["status"],
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

function mapCompanySuggestion(row: Row): CiCompanyFieldSuggestion {
  return {
    id: String(row.id),
    scanId: String(row.scanId),
    companyId: String(row.companyId),
    fieldName: String(row.fieldName) as CiCompanyFieldSuggestion["fieldName"],
    operation: String(row.operation) as CiCompanyFieldSuggestion["operation"],
    suggestedValue: json<string | string[]>(row.suggestedValueJson, ""),
    confidence: number(row.confidence),
    rationale: String(row.rationale),
    evidenceReferences: json(row.evidenceReferencesJson, []),
    status: String(row.status) as CiCompanyFieldSuggestion["status"],
    reviewedAt: text(row.reviewedAt),
    appliedAt: text(row.appliedAt),
    createdAt: String(row.createdAt),
  };
}

function mapCompanyProfileScan(row: Row): CiCompanyProfileScan {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    trigger: String(row.trigger) as CiCompanyProfileScan["trigger"],
    status: String(row.status) as CiCompanyProfileScan["status"],
    companyUpdatedAt: String(row.companyUpdatedAt),
    taskId: text(row.taskId),
    feedbackToken: text(row.feedbackToken),
    providerId: text(row.providerId),
    modelId: text(row.modelId),
    policyVersion: text(row.policyVersion),
    instructionVersion: String(row.instructionVersion),
    schemaVersion: String(row.schemaVersion),
    scanVersion: String(row.scanVersion),
    safeErrorCode: text(row.safeErrorCode),
    unresolvedReason: text(row.unresolvedReason),
    reviewOutcome: text(row.reviewOutcome),
    startedAt: String(row.startedAt),
    completedAt: text(row.completedAt),
    evidence: [],
    suggestions: [],
  };
}

const companyProfileScanSelect = `
  SELECT id, company_id AS companyId, trigger, status,
    company_updated_at AS companyUpdatedAt, task_id AS taskId,
    feedback_token AS feedbackToken, provider_id AS providerId,
    model_id AS modelId, policy_version AS policyVersion,
    instruction_version AS instructionVersion, schema_version AS schemaVersion,
    scan_version AS scanVersion, safe_error_code AS safeErrorCode,
    unresolved_reason AS unresolvedReason, review_outcome AS reviewOutcome,
    started_at AS startedAt, completed_at AS completedAt
  FROM ci_company_profile_scan_runs
`;

function profileJson(profile: CiCompanyProfile) {
  return JSON.stringify(profile);
}

function mapSource(row: Row): CiSource {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    companyName: text(row.companyName) ?? undefined,
    sourceType: String(row.sourceType),
    label: String(row.label),
    url: String(row.url),
    canonicalUrl: String(row.canonicalUrl),
    enabled: Boolean(row.enabled),
    cadenceHours: number(row.cadenceHours, 168),
    etag: text(row.etag),
    lastModified: text(row.lastModified),
    lastCheckedAt: text(row.lastCheckedAt),
    nextDueAt: text(row.nextDueAt),
    latestStatus: String(row.latestStatus),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

function categories(value: unknown) {
  if (typeof value !== "string") return [];
  return value.split("||").filter(Boolean);
}

function mapEvidence(row: Row): CiEvidenceSummary {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    companyName: String(row.companyName),
    sourceId: text(row.sourceId),
    versionNumber: number(row.versionNumber, 1),
    title: String(row.title),
    originalUrl: text(row.originalUrl),
    canonicalUrl: text(row.canonicalUrl),
    mediaType: String(row.mediaType),
    publishedAt: text(row.publishedAt),
    retrievedAt: String(row.retrievedAt),
    normalizedHash: String(row.normalizedHash),
    duplicateOfId: text(row.duplicateOfId),
    previousEvidenceId: text(row.previousEvidenceId),
    processingStatus: text(row.processingStatus) ?? "not_processed",
    categories: categories(row.categories),
  };
}

function mapInsight(row: Row): CiInsight {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    companyName: String(row.companyName),
    analysisId: String(row.analysisId),
    title: String(row.title),
    summary: String(row.summary),
    facts: json(row.factsJson, []),
    observations: json(row.observationsJson, []),
    assumptions: json(row.assumptionsJson, []),
    implications: json(row.implicationsJson, []),
    risks: json(row.risksJson, []),
    opportunities: json(row.opportunitiesJson, []),
    recommendedActions: json(row.recommendedActionsJson, []),
    strategicImportance: number(row.strategicImportance),
    relevance: number(row.relevance),
    confidence: number(row.confidence),
    novelty: number(row.novelty),
    recency: number(row.recency),
    evidenceQuality: number(row.evidenceQuality),
    feedbackScore: number(row.feedbackScore, 50),
    finalScore: number(row.finalScore),
    rankingPolicyVersion: String(row.rankingPolicyVersion),
    categories: json(row.categoriesJson, []),
    rationale: String(row.rationale),
    status: String(row.status) as CiInsight["status"],
    version: number(row.version, 1),
    generatedAt: String(row.generatedAt),
    evidence: [],
    providerId: text(row.providerId),
    modelId: text(row.modelId),
    policyVersion: text(row.policyVersion),
    taskId: text(row.taskId),
  };
}

const evidenceSelect = `
  SELECT e.id, e.company_id AS companyId, c.name AS companyName,
    e.source_id AS sourceId, e.version_number AS versionNumber, e.title,
    e.original_url AS originalUrl, e.canonical_url AS canonicalUrl,
    e.media_type AS mediaType, e.published_at AS publishedAt,
    e.retrieved_at AS retrievedAt, e.normalized_hash AS normalizedHash,
    e.duplicate_of_id AS duplicateOfId,
    e.previous_evidence_id AS previousEvidenceId,
    (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id
      ORDER BY pr.started_at DESC LIMIT 1) AS processingStatus,
    (SELECT GROUP_CONCAT(t.label, '||')
      FROM ci_evidence_classifications ec
      JOIN ci_taxonomy_terms t ON t.id = ec.term_id
      WHERE ec.evidence_id = e.id) AS categories
  FROM ci_evidence e
  JOIN ci_companies c ON c.id = e.company_id
`;

const insightSelect = `
  SELECT i.id, i.company_id AS companyId, c.name AS companyName,
    i.analysis_id AS analysisId, i.title, i.summary,
    i.facts_json AS factsJson, i.observations_json AS observationsJson,
    i.assumptions_json AS assumptionsJson, i.implications_json AS implicationsJson,
    i.risks_json AS risksJson, i.opportunities_json AS opportunitiesJson,
    i.recommended_actions_json AS recommendedActionsJson,
    i.strategic_importance AS strategicImportance, i.relevance,
    i.confidence, i.novelty, i.recency,
    i.evidence_quality AS evidenceQuality, i.feedback_score AS feedbackScore,
    i.final_score AS finalScore, i.ranking_policy_version AS rankingPolicyVersion,
    i.categories_json AS categoriesJson, i.rationale, i.status, i.version,
    i.generated_at AS generatedAt, a.provider_id AS providerId,
    a.model_id AS modelId, a.policy_version AS policyVersion, a.task_id AS taskId
  FROM ci_insights i
  JOIN ci_companies c ON c.id = i.company_id
  JOIN ci_analyses a ON a.id = i.analysis_id
`;

export interface EvidenceInsert {
  id: string;
  companyId: string;
  sourceId: string | null;
  versionNumber: number;
  previousEvidenceId: string | null;
  duplicateOfId: string | null;
  originalUrl: string | null;
  canonicalUrl: string | null;
  title: string;
  author: string | null;
  language: string | null;
  mediaType: string;
  publishedAt: string | null;
  retrievedAt: string;
  originalContent: string;
  normalizedContent: string;
  originalHash: string;
  normalizedHash: string;
  metadata: Record<string, unknown>;
}

export interface SourceCheckInsert {
  id: string;
  sourceId: string;
  status: string;
  httpStatus: number | null;
  requestedUrl: string;
  finalUrl: string | null;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  originalHash: string | null;
  normalizedHash: string | null;
  evidenceId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  checkedAt: string;
  durationMs: number;
}

export class D1CompetitiveIntelligenceRepository {
  constructor(readonly db: D1Database = env.DB) {}

  async getDashboard() {
    const [counts, latestCheck, categoriesResult, recentEvidence, insights] =
      await Promise.all([
        this.db.prepare(`
          SELECT
            (SELECT COUNT(*) FROM ci_companies WHERE status = 'active') AS activeCompanies,
            (SELECT COUNT(*) FROM ci_sources WHERE enabled = 1) AS activeSources,
            (SELECT COUNT(*) FROM ci_evidence) AS evidenceCount,
            (SELECT COUNT(*) FROM ci_evidence WHERE retrieved_at >= datetime('now', '-7 days')) AS recentEvidence,
            (SELECT COUNT(*) FROM ci_insights WHERE status = 'active') AS activeInsights,
            (SELECT COUNT(*) FROM ci_analyses WHERE status = 'unresolved') AS unresolvedAnalyses,
            (SELECT COUNT(*) FROM ci_source_checks WHERE status NOT IN ('captured','unchanged')) AS sourceIssues
        `).first<Row>(),
        this.db.prepare(`
          SELECT checked_at AS checkedAt, status
          FROM ci_source_checks ORDER BY checked_at DESC LIMIT 1
        `).first<Row>(),
        this.db.prepare(`
          SELECT t.label, COUNT(*) AS count
          FROM ci_evidence_classifications ec
          JOIN ci_taxonomy_terms t ON t.id = ec.term_id
          GROUP BY t.id ORDER BY count DESC, t.label LIMIT 8
        `).all<Row>(),
        this.listEvidence({ limit: 5 }),
        this.listInsights({ limit: 5 }),
      ]);
    return {
      activeCompanies: number(counts?.activeCompanies),
      activeSources: number(counts?.activeSources),
      evidenceCount: number(counts?.evidenceCount),
      recentEvidenceCount: number(counts?.recentEvidence),
      activeInsights: number(counts?.activeInsights),
      unresolvedAnalyses: number(counts?.unresolvedAnalyses),
      sourceIssues: number(counts?.sourceIssues),
      latestCheck: latestCheck
        ? { checkedAt: String(latestCheck.checkedAt), status: String(latestCheck.status) }
        : null,
      categories: categoriesResult.results.map((row) => ({
        label: String(row.label),
        count: number(row.count),
      })),
      recentEvidence,
      insights,
    };
  }

  async getShellStatus() {
    try {
      const row = await this.db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM ci_companies WHERE status = 'active') AS companies,
          (SELECT MAX(checked_at) FROM ci_source_checks WHERE status IN ('captured','unchanged')) AS lastCheck,
          (SELECT COUNT(*) FROM ci_analyses WHERE status = 'unresolved') AS unresolved
      `).first<Row>();
      return {
        connected: true,
        companies: number(row?.companies),
        lastCheck: text(row?.lastCheck),
        unresolved: number(row?.unresolved),
      };
    } catch {
      return { connected: false, companies: 0, lastCheck: null, unresolved: 0 };
    }
  }

  async listCompanies(options: { includeArchived?: boolean } = {}) {
    const result = await this.db.prepare(`
      SELECT id, name, slug, legal_entities_json AS legalEntitiesJson,
        website_url AS websiteUrl, product_urls_json AS productUrlsJson,
        social_urls_json AS socialUrlsJson, notes, status,
        created_at AS createdAt, updated_at AS updatedAt
      FROM ci_companies
      ${options.includeArchived ? "" : "WHERE status = 'active'"}
      ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, name
    `).all<Row>();
    return result.results.map(mapCompany);
  }

  async countActiveCompanies() {
    const row = await this.db.prepare(
      "SELECT COUNT(*) AS count FROM ci_companies WHERE status = 'active'",
    ).first<Row>();
    return number(row?.count);
  }

  async getCompany(id: string) {
    const row = await this.db.prepare(`
      SELECT id, name, slug, legal_entities_json AS legalEntitiesJson,
        website_url AS websiteUrl, product_urls_json AS productUrlsJson,
        social_urls_json AS socialUrlsJson, notes, status,
        created_at AS createdAt, updated_at AS updatedAt
      FROM ci_companies WHERE id = ? LIMIT 1
    `).bind(id).first<Row>();
    return row ? mapCompany(row) : null;
  }

  async createCompany(input: CiCompany) {
    if (await this.countActiveCompanies() >= 10) {
      throw new CiValidationError(
        "The MVP supports up to 10 active companies. Archive one before adding another.",
        "ACTIVE_COMPANY_LIMIT",
        409,
      );
    }
    try {
      await this.db.prepare(`
        INSERT INTO ci_companies (
          id, name, slug, legal_entities_json, website_url,
          product_urls_json, social_urls_json, notes, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        input.id,
        input.name,
        input.slug,
        JSON.stringify(input.legalEntities),
        input.websiteUrl,
        JSON.stringify(input.productUrls),
        JSON.stringify(input.socialUrls),
        input.notes,
        input.status,
        input.createdAt,
        input.updatedAt,
      ).run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "A company with this name or slug already exists.",
          "COMPANY_ALREADY_EXISTS",
          409,
        );
      }
      throw error;
    }
    return input;
  }

  async updateCompanyStatus(id: string, status: "active" | "archived", now: string) {
    if (status === "active" && await this.countActiveCompanies() >= 10) {
      throw new CiValidationError(
        "The MVP supports up to 10 active companies.",
        "ACTIVE_COMPANY_LIMIT",
        409,
      );
    }
    await this.db.prepare(
      "UPDATE ci_companies SET status = ?, updated_at = ? WHERE id = ?",
    ).bind(status, now, id).run();
  }

  async updateCompanyProfile(input: {
    companyId: string;
    expectedUpdatedAt: string;
    updatedAt: string;
    slug: string;
    before: CiCompanyProfile;
    after: CiCompanyProfile;
    revisionId: string;
    source: "manual" | "scan";
    scanId: string | null;
  }) {
    try {
      await this.db.batch([
        this.db.prepare(`
          INSERT INTO ci_company_profile_revisions (
            id, company_id, source, scan_id, before_profile_json,
            after_profile_json, created_at
          ) VALUES (
            ?, (SELECT id FROM ci_companies WHERE id = ? AND updated_at = ?),
            ?, ?, ?, ?, ?
          )
        `).bind(
          input.revisionId,
          input.companyId,
          input.expectedUpdatedAt,
          input.source,
          input.scanId,
          profileJson(input.before),
          profileJson(input.after),
          input.updatedAt,
        ),
        this.db.prepare(`
          UPDATE ci_companies SET name = ?, slug = ?, legal_entities_json = ?,
            website_url = ?, product_urls_json = ?, social_urls_json = ?,
            notes = ?, updated_at = ?
          WHERE id = ? AND updated_at = ?
        `).bind(
          input.after.name,
          input.slug,
          JSON.stringify(input.after.legalEntities),
          input.after.websiteUrl,
          JSON.stringify(input.after.productUrls),
          JSON.stringify(input.after.socialUrls),
          input.after.notes,
          input.updatedAt,
          input.companyId,
          input.expectedUpdatedAt,
        ),
      ]);
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "A company with this name already exists.",
          "COMPANY_ALREADY_EXISTS",
          409,
        );
      }
      if (error instanceof Error && /NOT NULL|constraint/i.test(error.message)) {
        throw new CiValidationError(
          "The company profile changed before this update could be saved.",
          "COMPANY_UPDATE_CONFLICT",
          409,
        );
      }
      throw error;
    }
  }

  async createCompanyProfileScanRun(scan: CiCompanyProfileScan) {
    try {
      await this.db.prepare(`
        INSERT INTO ci_company_profile_scan_runs (
          id, company_id, trigger, status, company_updated_at, task_id,
          feedback_token, provider_id, model_id, policy_version,
          instruction_version, schema_version, scan_version, safe_error_code,
          unresolved_reason, review_outcome, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        scan.id,
        scan.companyId,
        scan.trigger,
        scan.status,
        scan.companyUpdatedAt,
        scan.taskId,
        scan.feedbackToken,
        scan.providerId,
        scan.modelId,
        scan.policyVersion,
        scan.instructionVersion,
        scan.schemaVersion,
        scan.scanVersion,
        scan.safeErrorCode,
        scan.unresolvedReason,
        scan.reviewOutcome,
        scan.startedAt,
        scan.completedAt,
      ).run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "This company already has an active or equivalent initial profile scan.",
          "COMPANY_PROFILE_SCAN_CONFLICT",
          409,
        );
      }
      throw error;
    }
  }

  async updateCompanyProfileScanRun(
    scanId: string,
    update: {
      status: CiCompanyProfileScan["status"];
      taskId?: string | null;
      feedbackToken?: string | null;
      providerId?: string | null;
      modelId?: string | null;
      policyVersion?: string | null;
      safeErrorCode?: string | null;
      unresolvedReason?: string | null;
      completedAt?: string | null;
    },
  ) {
    const columns: string[] = ["status = ?"];
    const values: unknown[] = [update.status];
    const optional = [
      ["taskId", "task_id"],
      ["feedbackToken", "feedback_token"],
      ["providerId", "provider_id"],
      ["modelId", "model_id"],
      ["policyVersion", "policy_version"],
      ["safeErrorCode", "safe_error_code"],
      ["unresolvedReason", "unresolved_reason"],
      ["completedAt", "completed_at"],
    ] as const;
    for (const [key, column] of optional) {
      if (Object.hasOwn(update, key)) {
        columns.push(`${column} = ?`);
        values.push(update[key]);
      }
    }
    values.push(scanId);
    await this.db.prepare(`
      UPDATE ci_company_profile_scan_runs SET ${columns.join(", ")} WHERE id = ?
    `).bind(...values).run();
  }

  private async hydrateCompanyProfileScan(row: Row) {
    const scan = mapCompanyProfileScan(row);
    const [evidence, suggestions] = await Promise.all([
      this.db.prepare(`
        SELECT evidence_id AS evidenceId, canonical_url AS canonicalUrl,
          collection_status AS collectionStatus, error_code AS errorCode
        FROM ci_company_profile_scan_evidence
        WHERE scan_id = ? ORDER BY canonical_url
      `).bind(scan.id).all<Row>(),
      this.db.prepare(`
        SELECT id, scan_id AS scanId, company_id AS companyId,
          field_name AS fieldName, operation,
          suggested_value_json AS suggestedValueJson, confidence, rationale,
          evidence_references_json AS evidenceReferencesJson, status,
          reviewed_at AS reviewedAt, applied_at AS appliedAt,
          created_at AS createdAt
        FROM ci_company_field_suggestions
        WHERE scan_id = ? ORDER BY created_at, id
      `).bind(scan.id).all<Row>(),
    ]);
    scan.evidence = evidence.results.map((item) => ({
      evidenceId: text(item.evidenceId),
      canonicalUrl: String(item.canonicalUrl),
      collectionStatus: String(item.collectionStatus),
      errorCode: text(item.errorCode),
    }));
    scan.suggestions = suggestions.results.map(mapCompanySuggestion);
    return scan;
  }

  async getCompanyProfileScan(companyId: string, scanId: string) {
    const row = await this.db.prepare(`
      ${companyProfileScanSelect}
      WHERE company_id = ? AND id = ? LIMIT 1
    `).bind(companyId, scanId).first<Row>();
    return row ? this.hydrateCompanyProfileScan(row) : null;
  }

  async getInitialCompanyProfileScan(companyId: string) {
    const row = await this.db.prepare(`
      ${companyProfileScanSelect}
      WHERE company_id = ? AND trigger = 'initial'
      ORDER BY started_at DESC LIMIT 1
    `).bind(companyId).first<Row>();
    return row ? this.hydrateCompanyProfileScan(row) : null;
  }

  async listCompanyProfileScans(companyId: string) {
    const result = await this.db.prepare(`
      ${companyProfileScanSelect}
      WHERE company_id = ? ORDER BY started_at DESC
    `).bind(companyId).all<Row>();
    return Promise.all(result.results.map((row) => this.hydrateCompanyProfileScan(row)));
  }

  async addCompanyProfileScanEvidence(input: {
    scanId: string;
    evidenceId: string | null;
    canonicalUrl: string;
    collectionStatus: string;
    errorCode: string | null;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_company_profile_scan_evidence (
        scan_id, evidence_id, canonical_url, collection_status, error_code
      ) VALUES (?, ?, ?, ?, ?)
    `).bind(
      input.scanId,
      input.evidenceId,
      input.canonicalUrl,
      input.collectionStatus,
      input.errorCode,
    ).run();
  }

  async insertCompanyFieldSuggestions(suggestions: CiCompanyFieldSuggestion[]) {
    if (!suggestions.length) return;
    await this.db.batch(suggestions.map((suggestion) => this.db.prepare(`
      INSERT INTO ci_company_field_suggestions (
        id, scan_id, company_id, field_name, operation, suggested_value_json,
        confidence, rationale, evidence_references_json, status, reviewed_at,
        applied_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      suggestion.id,
      suggestion.scanId,
      suggestion.companyId,
      suggestion.fieldName,
      suggestion.operation,
      JSON.stringify(suggestion.suggestedValue),
      suggestion.confidence,
      suggestion.rationale,
      JSON.stringify(suggestion.evidenceReferences),
      suggestion.status,
      suggestion.reviewedAt,
      suggestion.appliedAt,
      suggestion.createdAt,
    )));
  }

  async listCompanyProfileRevisions(companyId: string) {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, source, scan_id AS scanId,
        before_profile_json AS beforeProfileJson,
        after_profile_json AS afterProfileJson, created_at AS createdAt
      FROM ci_company_profile_revisions
      WHERE company_id = ? ORDER BY created_at DESC
    `).bind(companyId).all<Row>();
    return result.results.map((row): CiCompanyProfileRevision => ({
      id: String(row.id),
      companyId: String(row.companyId),
      source: String(row.source) as CiCompanyProfileRevision["source"],
      scanId: text(row.scanId),
      beforeProfile: json(row.beforeProfileJson, {} as CiCompanyProfile),
      afterProfile: json(row.afterProfileJson, {} as CiCompanyProfile),
      createdAt: String(row.createdAt),
    }));
  }

  async applyCompanyProfileReview(input: {
    companyId: string;
    scanId: string;
    expectedUpdatedAt: string;
    updatedAt: string;
    revisionId: string;
    before: CiCompanyProfile;
    after: CiCompanyProfile;
    slug: string;
    reviewOutcome: string;
    decisions: Array<{
      suggestionId: string;
      status: "applied" | "edited" | "rejected";
      suggestedValue: string | string[];
      applied: boolean;
    }>;
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_company_profile_revisions (
          id, company_id, source, scan_id, before_profile_json,
          after_profile_json, created_at
        ) VALUES (
          ?, (SELECT id FROM ci_companies WHERE id = ? AND updated_at = ?),
          'scan', ?, ?, ?, ?
        )
      `).bind(
        input.revisionId,
        input.companyId,
        input.expectedUpdatedAt,
        input.scanId,
        profileJson(input.before),
        profileJson(input.after),
        input.updatedAt,
      ),
      this.db.prepare(`
        UPDATE ci_companies SET name = ?, slug = ?, legal_entities_json = ?,
          website_url = ?, product_urls_json = ?, social_urls_json = ?,
          notes = ?, updated_at = ?
        WHERE id = ? AND updated_at = ?
      `).bind(
        input.after.name,
        input.slug,
        JSON.stringify(input.after.legalEntities),
        input.after.websiteUrl,
        JSON.stringify(input.after.productUrls),
        JSON.stringify(input.after.socialUrls),
        input.after.notes,
        input.updatedAt,
        input.companyId,
        input.expectedUpdatedAt,
      ),
    ];
    for (const decision of input.decisions) {
      statements.push(this.db.prepare(`
        UPDATE ci_company_field_suggestions
        SET status = ?, suggested_value_json = ?, reviewed_at = ?,
          applied_at = ?
        WHERE id = ? AND scan_id = ? AND company_id = ? AND status = 'pending'
      `).bind(
        decision.status,
        JSON.stringify(decision.suggestedValue),
        input.updatedAt,
        decision.applied ? input.updatedAt : null,
        decision.suggestionId,
        input.scanId,
        input.companyId,
      ));
    }
    statements.push(this.db.prepare(`
      UPDATE ci_company_profile_scan_runs
      SET status = 'completed', review_outcome = ?, completed_at = ?
      WHERE id = ? AND company_id = ? AND status = 'pending_review'
    `).bind(
      input.reviewOutcome,
      input.updatedAt,
      input.scanId,
      input.companyId,
    ));
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "A company with this name already exists.",
          "COMPANY_ALREADY_EXISTS",
          409,
        );
      }
      if (error instanceof Error && /NOT NULL|constraint/i.test(error.message)) {
        throw new CiValidationError(
          "The company changed after this scan. Review the suggestions against the latest profile.",
          "COMPANY_SCAN_REVIEW_CONFLICT",
          409,
        );
      }
      throw error;
    }
  }

  async listSources(companyId?: string) {
    const query = `
      SELECT s.id, s.company_id AS companyId, c.name AS companyName,
        s.source_type AS sourceType, s.label, s.url,
        s.canonical_url AS canonicalUrl, s.enabled,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
      ${companyId ? "WHERE s.company_id = ?" : ""}
      ORDER BY c.name, s.label
    `;
    const statement = this.db.prepare(query);
    const result = await (companyId ? statement.bind(companyId) : statement).all<Row>();
    return result.results.map(mapSource);
  }

  async getSource(id: string) {
    const row = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId, c.name AS companyName,
        s.source_type AS sourceType, s.label, s.url,
        s.canonical_url AS canonicalUrl, s.enabled,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
      WHERE s.id = ? LIMIT 1
    `).bind(id).first<Row>();
    return row ? mapSource(row) : null;
  }

  async createSource(source: CiSource) {
    try {
      await this.db.prepare(`
        INSERT INTO ci_sources (
          id, company_id, source_type, label, url, canonical_url, enabled,
          cadence_hours, etag, last_modified, last_checked_at, next_due_at,
          latest_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        source.id,
        source.companyId,
        source.sourceType,
        source.label,
        source.url,
        source.canonicalUrl,
        source.enabled ? 1 : 0,
        source.cadenceHours,
        source.etag,
        source.lastModified,
        source.lastCheckedAt,
        source.nextDueAt,
        source.latestStatus,
        source.createdAt,
        source.updatedAt,
      ).run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "This company already monitors that source URL.",
          "SOURCE_ALREADY_EXISTS",
          409,
        );
      }
      throw error;
    }
    return source;
  }

  async listDueSources(now: string, limit: number) {
    const result = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId, c.name AS companyName,
        s.source_type AS sourceType, s.label, s.url,
        s.canonical_url AS canonicalUrl, s.enabled,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
      WHERE s.enabled = 1 AND (s.next_due_at IS NULL OR s.next_due_at <= ?)
      ORDER BY COALESCE(s.next_due_at, s.created_at) LIMIT ?
    `).bind(now, limit).all<Row>();
    return result.results.map(mapSource);
  }

  async claimSourceScan(sourceId: string, now: string) {
    const result = await this.db.prepare(`
      UPDATE ci_sources SET latest_status = 'scanning', updated_at = ?
      WHERE id = ? AND enabled = 1 AND latest_status != 'scanning'
    `).bind(now, sourceId).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  async latestEvidenceForSource(sourceId: string) {
    const row = await this.db.prepare(`
      SELECT id, version_number AS versionNumber, normalized_hash AS normalizedHash
      FROM ci_evidence WHERE source_id = ?
      ORDER BY version_number DESC LIMIT 1
    `).bind(sourceId).first<Row>();
    return row
      ? {
          id: String(row.id),
          versionNumber: number(row.versionNumber),
          normalizedHash: String(row.normalizedHash),
        }
      : null;
  }

  async latestEvidenceForCanonicalUrl(companyId: string, canonicalUrl: string) {
    const row = await this.db.prepare(`
      SELECT id, version_number AS versionNumber, normalized_hash AS normalizedHash
      FROM ci_evidence WHERE company_id = ? AND canonical_url = ?
      ORDER BY version_number DESC, retrieved_at DESC LIMIT 1
    `).bind(companyId, canonicalUrl).first<Row>();
    return row
      ? {
          id: String(row.id),
          versionNumber: number(row.versionNumber),
          normalizedHash: String(row.normalizedHash),
        }
      : null;
  }

  async findEvidenceByHash(normalizedHash: string, excludeSourceId?: string) {
    const row = await this.db.prepare(`
      SELECT id FROM ci_evidence
      WHERE normalized_hash = ? ${excludeSourceId ? "AND (source_id IS NULL OR source_id != ?)" : ""}
      ORDER BY retrieved_at LIMIT 1
    `).bind(...(excludeSourceId ? [normalizedHash, excludeSourceId] : [normalizedHash])).first<Row>();
    return row ? String(row.id) : null;
  }

  async insertEvidence(input: EvidenceInsert) {
    await this.db.prepare(`
      INSERT INTO ci_evidence (
        id, company_id, source_id, version_number, previous_evidence_id,
        duplicate_of_id, original_url, canonical_url, title, author, language,
        media_type, published_at, retrieved_at, original_content,
        normalized_content, original_hash, normalized_hash, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.companyId,
      input.sourceId,
      input.versionNumber,
      input.previousEvidenceId,
      input.duplicateOfId,
      input.originalUrl,
      input.canonicalUrl,
      input.title,
      input.author,
      input.language,
      input.mediaType,
      input.publishedAt,
      input.retrievedAt,
      input.originalContent,
      input.normalizedContent,
      input.originalHash,
      input.normalizedHash,
      JSON.stringify(input.metadata),
      input.retrievedAt,
    ).run();
  }

  async recordSourceCheck(input: SourceCheckInsert, nextDueAt: string) {
    await this.db.batch([
      this.db.prepare(`
        INSERT INTO ci_source_checks (
          id, source_id, status, http_status, requested_url, final_url,
          content_type, etag, last_modified, original_hash, normalized_hash,
          evidence_id, error_code, error_message, checked_at, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        input.id,
        input.sourceId,
        input.status,
        input.httpStatus,
        input.requestedUrl,
        input.finalUrl,
        input.contentType,
        input.etag,
        input.lastModified,
        input.originalHash,
        input.normalizedHash,
        input.evidenceId,
        input.errorCode,
        input.errorMessage,
        input.checkedAt,
        input.durationMs,
      ),
      this.db.prepare(`
        UPDATE ci_sources SET latest_status = ?, last_checked_at = ?,
          next_due_at = ?, etag = COALESCE(?, etag),
          last_modified = COALESCE(?, last_modified), updated_at = ?
        WHERE id = ?
      `).bind(
        input.status,
        input.checkedAt,
        nextDueAt,
        input.etag,
        input.lastModified,
        input.checkedAt,
        input.sourceId,
      ),
    ]);
  }

  async insertProcessingRun(input: {
    id: string;
    evidenceId: string;
    pipelineVersion: string;
    status: string;
    stages: Record<string, unknown>;
    errorCode: string | null;
    aiTaskId: string | null;
    startedAt: string;
    completedAt: string | null;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_processing_runs (
        id, evidence_id, pipeline_version, status, stages_json, error_code,
        ai_task_id, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.evidenceId,
      input.pipelineVersion,
      input.status,
      JSON.stringify(input.stages),
      input.errorCode,
      input.aiTaskId,
      input.startedAt,
      input.completedAt,
    ).run();
  }

  async replaceDeterministicClassifications(
    evidenceId: string,
    terms: Array<{ slug: string; confidence: number }>,
    id: () => string,
  ) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        "DELETE FROM ci_evidence_classifications WHERE evidence_id = ? AND classification_source = 'deterministic'",
      ).bind(evidenceId),
    ];
    for (const term of terms) {
      statements.push(this.db.prepare(`
        INSERT OR IGNORE INTO ci_evidence_classifications (
          id, evidence_id, term_id, classification_source, confidence, corrected
        )
        SELECT ?, ?, id, 'deterministic', ?, 0
        FROM ci_taxonomy_terms WHERE slug = ? AND active = 1
      `).bind(id(), evidenceId, term.confidence, term.slug));
    }
    await this.db.batch(statements);
  }

  async correctClassifications(
    evidenceId: string,
    slugs: string[],
    id: () => string,
    now: string,
  ) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        "DELETE FROM ci_evidence_classifications WHERE evidence_id = ?",
      ).bind(evidenceId),
    ];
    for (const slug of [...new Set(slugs)]) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_evidence_classifications (
          id, evidence_id, term_id, classification_source,
          confidence, corrected, created_at
        )
        SELECT ?, ?, id, ?, 1, 1, ?
        FROM ci_taxonomy_terms WHERE slug = ? AND active = 1
      `).bind(id(), evidenceId, `user:${now}`, now, slug));
    }
    await this.db.batch(statements);
  }

  async addAnnotation(input: {
    id: string;
    entityType: string;
    entityId: string;
    body: string;
    createdAt: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_annotations (id, entity_type, entity_id, body, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.entityType,
      input.entityId,
      input.body,
      input.createdAt,
    ).run();
  }

  async listAnnotations(entityType: string, entityId: string) {
    const result = await this.db.prepare(`
      SELECT id, body, created_at AS createdAt
      FROM ci_annotations WHERE entity_type = ? AND entity_id = ?
      ORDER BY created_at DESC
    `).bind(entityType, entityId).all<Row>();
    return result.results.map((row) => ({
      id: String(row.id),
      body: String(row.body),
      createdAt: String(row.createdAt),
    }));
  }

  async listEvidence(options: {
    companyId?: string;
    query?: string;
    category?: string;
    limit?: number;
  } = {}) {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.companyId) {
      where.push("e.company_id = ?");
      values.push(options.companyId);
    }
    if (options.query) {
      where.push("(e.title LIKE ? OR e.normalized_content LIKE ?)");
      const pattern = `%${options.query.replace(/[%_]/g, "")}%`;
      values.push(pattern, pattern);
    }
    if (options.category) {
      where.push(`EXISTS (
        SELECT 1 FROM ci_evidence_classifications ec2
        JOIN ci_taxonomy_terms t2 ON t2.id = ec2.term_id
        WHERE ec2.evidence_id = e.id AND t2.slug = ?
      )`);
      values.push(options.category);
    }
    values.push(Math.min(100, Math.max(1, options.limit ?? 50)));
    const result = await this.db.prepare(`
      ${evidenceSelect}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY e.retrieved_at DESC LIMIT ?
    `).bind(...values).all<Row>();
    return result.results.map(mapEvidence);
  }

  async getEvidence(id: string): Promise<CiEvidenceDetail | null> {
    const row = await this.db.prepare(`
      SELECT e.id, e.company_id AS companyId, c.name AS companyName,
      e.source_id AS sourceId, e.version_number AS versionNumber, e.title,
      e.original_url AS originalUrl, e.canonical_url AS canonicalUrl,
      e.media_type AS mediaType, e.published_at AS publishedAt,
      e.retrieved_at AS retrievedAt, e.normalized_hash AS normalizedHash,
      e.duplicate_of_id AS duplicateOfId,
      e.previous_evidence_id AS previousEvidenceId,
      (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id
        ORDER BY pr.started_at DESC LIMIT 1) AS processingStatus,
      (SELECT GROUP_CONCAT(t.label, '||')
        FROM ci_evidence_classifications ec
        JOIN ci_taxonomy_terms t ON t.id = ec.term_id
        WHERE ec.evidence_id = e.id) AS categories,
      e.author, e.language, e.original_content AS originalContent,
      e.normalized_content AS normalizedContent, e.original_hash AS originalHash,
      e.metadata_json AS metadataJson, s.label AS sourceLabel
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id
      LEFT JOIN ci_sources s ON s.id = e.source_id
      WHERE e.id = ? LIMIT 1
    `).bind(id).first<Row>();
    if (!row) return null;
    const [checks, stages] = await Promise.all([
      this.db.prepare(`
        SELECT id, status, checked_at AS checkedAt, http_status AS httpStatus,
          final_url AS finalUrl, error_code AS errorCode
        FROM ci_source_checks WHERE evidence_id = ? ORDER BY checked_at DESC
      `).bind(id).all<Row>(),
      this.db.prepare(`
        SELECT id, pipeline_version AS pipelineVersion, status,
          stages_json AS stagesJson, error_code AS errorCode,
          started_at AS startedAt, completed_at AS completedAt
        FROM ci_processing_runs WHERE evidence_id = ? ORDER BY started_at DESC
      `).bind(id).all<Row>(),
    ]);
    return {
      ...mapEvidence(row),
      author: text(row.author),
      language: text(row.language),
      originalContent: String(row.originalContent),
      normalizedContent: String(row.normalizedContent),
      originalHash: String(row.originalHash),
      metadata: json(row.metadataJson, {}),
      sourceLabel: text(row.sourceLabel),
      checks: checks.results.map((check) => ({
        id: String(check.id),
        status: String(check.status),
        checkedAt: String(check.checkedAt),
        httpStatus: check.httpStatus == null ? null : number(check.httpStatus),
        finalUrl: text(check.finalUrl),
        errorCode: text(check.errorCode),
      })),
      stages: stages.results.map((stage) => ({
        id: String(stage.id),
        pipelineVersion: String(stage.pipelineVersion),
        status: String(stage.status),
        stages: json(stage.stagesJson, {}),
        errorCode: text(stage.errorCode),
        startedAt: String(stage.startedAt),
        completedAt: text(stage.completedAt),
      })),
    };
  }

  async nextAnalysisVersion(evidenceId: string) {
    const row = await this.db.prepare(
      "SELECT MAX(version) AS version FROM ci_analyses WHERE evidence_id = ?",
    ).bind(evidenceId).first<Row>();
    return number(row?.version) + 1;
  }

  async latestAnalysisForEvidence(evidenceId: string) {
    const row = await this.db.prepare(`
      SELECT id FROM ci_analyses WHERE evidence_id = ?
      ORDER BY version DESC LIMIT 1
    `).bind(evidenceId).first<Row>();
    return row ? String(row.id) : null;
  }

  async insertAnalysis(input: {
    id: string;
    companyId: string;
    evidenceId: string;
    taskId: string | null;
    feedbackToken: string | null;
    version: number;
    status: string;
    output: CiAnalysisOutput | Record<string, never>;
    confidence: number;
    instructionVersion: string;
    schemaVersion: string;
    analysisVersion: string;
    policyVersion: string | null;
    providerId: string | null;
    modelId: string | null;
    unresolvedReason: string | null;
    supersedesId: string | null;
    generatedAt: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_analyses (
        id, company_id, evidence_id, task_id, feedback_token, version, status,
        output_json, confidence, instruction_version, schema_version,
        analysis_version, policy_version, provider_id, model_id,
        unresolved_reason, supersedes_id, generated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.companyId,
      input.evidenceId,
      input.taskId,
      input.feedbackToken,
      input.version,
      input.status,
      JSON.stringify(input.output),
      input.confidence,
      input.instructionVersion,
      input.schemaVersion,
      input.analysisVersion,
      input.policyVersion,
      input.providerId,
      input.modelId,
      input.unresolvedReason,
      input.supersedesId,
      input.generatedAt,
    ).run();
  }

  async insertInsight(input: {
    id: string;
    companyId: string;
    analysisId: string;
    title: string;
    summary: string;
    facts: unknown[];
    observations: string[];
    assumptions: string[];
    implications: string[];
    risks: string[];
    opportunities: string[];
    recommendedActions: string[];
    strategicImportance: number;
    relevance: number;
    confidence: number;
    novelty: number;
    recency: number;
    evidenceQuality: number;
    feedbackScore: number;
    finalScore: number;
    rankingPolicyVersion: string;
    categories: string[];
    rationale: string;
    generatedAt: string;
    evidence: Array<{ evidenceId: string; excerpt: string; claim: string }>;
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_insights (
          id, company_id, analysis_id, title, summary, facts_json,
          observations_json, assumptions_json, implications_json, risks_json,
          opportunities_json, recommended_actions_json, strategic_importance,
          relevance, confidence, novelty, recency, evidence_quality,
          feedback_score, final_score, ranking_policy_version, categories_json,
          rationale, status, version, generated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?)
      `).bind(
        input.id,
        input.companyId,
        input.analysisId,
        input.title,
        input.summary,
        JSON.stringify(input.facts),
        JSON.stringify(input.observations),
        JSON.stringify(input.assumptions),
        JSON.stringify(input.implications),
        JSON.stringify(input.risks),
        JSON.stringify(input.opportunities),
        JSON.stringify(input.recommendedActions),
        input.strategicImportance,
        input.relevance,
        input.confidence,
        input.novelty,
        input.recency,
        input.evidenceQuality,
        input.feedbackScore,
        input.finalScore,
        input.rankingPolicyVersion,
        JSON.stringify(input.categories),
        input.rationale,
        input.generatedAt,
      ),
    ];
    for (const evidence of input.evidence) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_insight_evidence (insight_id, evidence_id, excerpt, claim)
        VALUES (?, ?, ?, ?)
      `).bind(input.id, evidence.evidenceId, evidence.excerpt, evidence.claim));
    }
    await this.db.batch(statements);
  }

  async supersedeInsightsForEvidence(evidenceId: string) {
    await this.db.prepare(`
      UPDATE ci_insights SET status = 'superseded'
      WHERE status = 'active' AND analysis_id IN (
        SELECT id FROM ci_analyses WHERE evidence_id = ?
      )
    `).bind(evidenceId).run();
  }

  async listInsights(options: {
    companyId?: string;
    query?: string;
    status?: string;
    limit?: number;
  } = {}) {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.companyId) {
      where.push("i.company_id = ?");
      values.push(options.companyId);
    }
    if (options.query) {
      where.push("(i.title LIKE ? OR i.summary LIKE ?)");
      const pattern = `%${options.query.replace(/[%_]/g, "")}%`;
      values.push(pattern, pattern);
    }
    where.push("i.status = ?");
    values.push(options.status ?? "active");
    values.push(Math.min(100, Math.max(1, options.limit ?? 50)));
    const result = await this.db.prepare(`
      ${insightSelect}
      WHERE ${where.join(" AND ")}
      ORDER BY i.final_score DESC, i.generated_at DESC, i.id LIMIT ?
    `).bind(...values).all<Row>();
    return result.results.map(mapInsight);
  }

  async getInsight(id: string) {
    const row = await this.db.prepare(`
      ${insightSelect} WHERE i.id = ? LIMIT 1
    `).bind(id).first<Row>();
    if (!row) return null;
    const insight = mapInsight(row);
    const evidence = await this.db.prepare(`
      SELECT e.id, e.title, ie.excerpt, ie.claim,
        e.original_url AS originalUrl, e.published_at AS publishedAt,
        e.retrieved_at AS retrievedAt
      FROM ci_insight_evidence ie
      JOIN ci_evidence e ON e.id = ie.evidence_id
      WHERE ie.insight_id = ? ORDER BY e.retrieved_at DESC
    `).bind(id).all<Row>();
    insight.evidence = evidence.results.map((item) => ({
      id: String(item.id),
      title: String(item.title),
      excerpt: String(item.excerpt),
      claim: String(item.claim),
      originalUrl: text(item.originalUrl),
      publishedAt: text(item.publishedAt),
      retrievedAt: String(item.retrievedAt),
    }));
    return insight;
  }

  async updateInsightStatus(id: string, status: CiInsight["status"]) {
    await this.db.prepare("UPDATE ci_insights SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }

  async updateInsightFeedbackScore(id: string, score: number) {
    const insight = await this.getInsight(id);
    if (!insight) return;
    const finalScore = Math.min(
      100,
      Math.max(
        0,
        Math.round(
          insight.finalScore + (score - insight.feedbackScore) * 0.05,
        ),
      ),
    );
    await this.db.prepare(`
      UPDATE ci_insights SET feedback_score = ?, final_score = ? WHERE id = ?
    `).bind(score, finalScore, id).run();
  }

  async getAnalysisFeedbackContext(insightId: string) {
    const row = await this.db.prepare(`
      SELECT a.task_id AS taskId, a.feedback_token AS feedbackToken
      FROM ci_insights i JOIN ci_analyses a ON a.id = i.analysis_id
      WHERE i.id = ? LIMIT 1
    `).bind(insightId).first<Row>();
    return row
      ? { taskId: text(row.taskId), feedbackToken: text(row.feedbackToken) }
      : null;
  }

  async addFeedback(input: {
    id: string;
    entityType: string;
    entityId: string;
    taskId: string | null;
    outcome: string;
    helpful: boolean | null;
    comment: string | null;
    createdAt: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_feedback (
        id, entity_type, entity_id, task_id, outcome, helpful, comment, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.entityType,
      input.entityId,
      input.taskId,
      input.outcome,
      input.helpful == null ? null : input.helpful ? 1 : 0,
      input.comment,
      input.createdAt,
    ).run();
  }

  async nextBriefVersion(companyId: string) {
    const row = await this.db.prepare(
      "SELECT MAX(version) AS version FROM ci_briefs WHERE company_id = ?",
    ).bind(companyId).first<Row>();
    return number(row?.version) + 1;
  }

  async latestBrief(companyId: string) {
    const row = await this.db.prepare(`
      SELECT id FROM ci_briefs WHERE company_id = ?
      ORDER BY version DESC LIMIT 1
    `).bind(companyId).first<Row>();
    return row ? String(row.id) : null;
  }

  async insertBrief(input: {
    id: string;
    companyId: string;
    title: string;
    contentMarkdown: string;
    version: number;
    supersedesId: string | null;
    generatedAt: string;
    evidenceIds: string[];
  }) {
    const statements: D1PreparedStatement[] = [];
    if (input.supersedesId) {
      statements.push(
        this.db.prepare("UPDATE ci_briefs SET status = 'superseded' WHERE id = ?")
          .bind(input.supersedesId),
      );
    }
    statements.push(this.db.prepare(`
      INSERT INTO ci_briefs (
        id, company_id, title, content_markdown, version, status,
        analysis_version, instruction_version, schema_version,
        supersedes_id, generated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', '1.0.0', '1.0.0', '1.0.0', ?, ?)
    `).bind(
      input.id,
      input.companyId,
      input.title,
      input.contentMarkdown,
      input.version,
      input.supersedesId,
      input.generatedAt,
    ));
    for (const evidenceId of [...new Set(input.evidenceIds)]) {
      statements.push(this.db.prepare(
        "INSERT INTO ci_brief_evidence (brief_id, evidence_id) VALUES (?, ?)",
      ).bind(input.id, evidenceId));
    }
    await this.db.batch(statements);
  }

  async listBriefs(companyId?: string) {
    const statement = this.db.prepare(`
      SELECT b.id, b.company_id AS companyId, c.name AS companyName, b.title,
        b.content_markdown AS contentMarkdown, b.version, b.status,
        b.generated_at AS generatedAt,
        (SELECT COUNT(*) FROM ci_brief_evidence be WHERE be.brief_id = b.id) AS evidenceCount
      FROM ci_briefs b JOIN ci_companies c ON c.id = b.company_id
      ${companyId ? "WHERE b.company_id = ?" : ""}
      ORDER BY b.generated_at DESC
    `);
    const result = await (companyId ? statement.bind(companyId) : statement).all<Row>();
    return result.results.map((row): CiBrief => ({
      id: String(row.id),
      companyId: String(row.companyId),
      companyName: String(row.companyName),
      title: String(row.title),
      contentMarkdown: String(row.contentMarkdown),
      version: number(row.version),
      status: String(row.status) as CiBrief["status"],
      generatedAt: String(row.generatedAt),
      evidenceCount: number(row.evidenceCount),
    }));
  }

  async getBrief(id: string) {
    const row = await this.db.prepare(`
      SELECT b.id, b.company_id AS companyId, c.name AS companyName, b.title,
        b.content_markdown AS contentMarkdown, b.version, b.status,
        b.generated_at AS generatedAt,
        (SELECT COUNT(*) FROM ci_brief_evidence be WHERE be.brief_id = b.id) AS evidenceCount
      FROM ci_briefs b JOIN ci_companies c ON c.id = b.company_id
      WHERE b.id = ? LIMIT 1
    `).bind(id).first<Row>();
    return row ? {
      id: String(row.id),
      companyId: String(row.companyId),
      companyName: String(row.companyName),
      title: String(row.title),
      contentMarkdown: String(row.contentMarkdown),
      version: number(row.version),
      status: String(row.status) as CiBrief["status"],
      generatedAt: String(row.generatedAt),
      evidenceCount: number(row.evidenceCount),
    } satisfies CiBrief : null;
  }

  async getHealth() {
    const row = await this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM ci_sources WHERE enabled = 1) AS sources,
        (SELECT MAX(checked_at) FROM ci_source_checks WHERE status IN ('captured','unchanged')) AS lastSuccess,
        (SELECT COUNT(*) FROM ci_processing_runs WHERE status != 'completed') AS unresolved
    `).first<Row>();
    return {
      configuredSources: number(row?.sources),
      lastSuccessfulCheck: text(row?.lastSuccess),
      unresolvedProcessing: number(row?.unresolved),
    };
  }
}

let repository: D1CompetitiveIntelligenceRepository | undefined;

export function getCiRepository() {
  repository ??= new D1CompetitiveIntelligenceRepository();
  return repository;
}
