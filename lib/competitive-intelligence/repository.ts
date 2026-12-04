import { workspaceDb, perWorkspace } from "../workspace/server";
import type { HostRouteEntry } from "./blocked-routes";
import { listProductOverrides } from "./company-product-overrides";
import { ANSWER_ENTITY_TYPE, type UnsureItem } from "./assistant-questions";
import { AUTO_FILE_MIN_CONFIDENCE } from "./auto-filing";
import { sourceClassOf } from "./grades";
import { regulatorUpdateTitle } from "./regulator-chat";
import type {
  CiGovernanceUpdate,
  CiAnalysisOutput,
  CiBrief,
  CiCompany,
  CiDataSource,
  CiCompanyPortfolioSummary,
  CiCompanyFieldSuggestion,
  CiCompanyKnowledgeCandidate,
  CiCompanyKnowledgeItem,
  CiCompanyProfile,
  CiCompanyProfileRevision,
  CiCompanyProfileScan,
  CiEvidenceDetail,
  CiEvidenceSummary,
  CiInsight,
  CiOperation,
  CiOperationalIssue,
  CiProfileProposalRun,
  CiRegulatorSettings,
  CiScanManifestEntry,
  CiSource,
} from "./types";
import { CiValidationError, CI_ANALYSIS_SCHEMA_VERSION } from "./types";
import { resolveDataSources } from "./data-sources";
import { contentKey, filePreparationStatus, type DatasetFileRow, type DuplicateKey } from "../dataset-files";
import { evidenceIdOf, type StatementSource } from "../statements";
import { CURRENT_MAP_KEY_SQL, DEFAULT_AXES, positioningMapKey, THINKING_POINT_UPSERT_SQL } from "../context-manual";
import { STATEMENT_SENTIMENT_UPSERT_SQL, isSentiment, type SentimentRecord } from "../statement-sentiment";
import { buildCascadeDelete, type ArchiveEntity, type ArchivedItem, type ForeignKey } from "./archive";
import { enforceActiveOrganisationLimit, latestSuccessfulUpdate } from "./portfolio";
import { markProcessedStatements, type CiEvidenceProduct, type CiEvidenceProductLink } from "./evidence-products";
import { D1NamedThingRepository } from "./named-things-repository";
import { D1SignalRepository } from "./signals-repository";
import { D1PageStructureRepository } from "./page-structure-repository";
import { recordPageStructureShadow } from "./page-structure-shadow";
import { recordEvidenceDate } from "./evidence-dates";
import { recordEvidenceChangeShadow } from "./page-change-shadow";
import { recordGeoShadow, geoLayerEnabled } from "./geo-shadow";
import { extractCompanyPresence } from "./company-presence";
import { D1GeoRepository } from "./geo-repository";
import { normalizeLanguage } from "./languages";
import { asKind, D1EntityRepository } from "./entity-repository";
import type { RegulationKind } from "./regulation-candidates";
import type { PublishingRow } from "./company-cadence";
import { tableExists } from "../table-exists";
import { isScanCadence, type ScanCadence } from "../regulator-schedule";
import type { PageOptions, ResultPage } from "../result-page";

type Row = Record<string, unknown>;

function restrictCompanies(where: string[], values: unknown[], column: string, companyIds?: string[]) {
  if (companyIds === undefined) return;
  where.push(`${column} IN (SELECT value FROM json_each(?))`);
  values.push(JSON.stringify(companyIds));
}

const PUBLIC_ACQUISITIONS = ["public_source", "backfill", "company_profile_scan", "search_grounded_discovery", "user_selected_public_snapshot"];
import { ERROR_PAGE_SQL, looksLikeErrorPage } from "./capture-quality";
import { descriptiveTitle } from "./content";

const NOT_DISCOVERY = "COALESCE(json_extract(e.metadata_json, '$.acquisition'), '') != 'search_grounded_discovery'";
/**
 * Statements skip background discovery lookups, but not an official-channel search a person asked for:
 * its report is the answer they wanted read (deadlines, consultations), so it must reach Statements and Timeline.
 */
const NOT_BACKGROUND_DISCOVERY = `(${NOT_DISCOVERY} OR json_extract(e.metadata_json, '$.asked_in') IS NOT NULL)`;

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
    aliases: json<string[]>(row.aliasesJson, []),
    ownedDomains: json<string[]>(row.ownedDomainsJson, []),
    nameShared: Number(row.nameShared) === 1,
    websiteUrl: text(row.websiteUrl),
    productUrls: json<string[]>(row.productUrlsJson, []),
    socialUrls: json<string[]>(row.socialUrlsJson, []),
    notes: text(row.notes),
    status: String(row.status) as CiCompany["status"],
    category: String(row.category ?? "competitor") as CiCompany["category"],
    websiteValidatedAt: text(row.websiteValidatedAt),
    logoUrl: text(row.logoUrl),
    logoSource: text(row.logoSource) as CiCompany["logoSource"],
    logoUpdatedAt: text(row.logoUpdatedAt),
    recognitionState: String(row.recognitionState ?? "unvalidated") as CiCompany["recognitionState"],
    scanState: String(row.scanState ?? "unscanned") as CiCompany["scanState"],
    organisationType: text(row.organisationType),
    relationships: json<CiCompany["relationships"]>(row.relationshipsJson, []),
    updateSources: json<CiCompany["updateSources"]>(row.updateSourceUrlsJson, []),
    dataSources: resolveDataSources(json<CiDataSource[]>(row.dataSourcesJson, []), {
      websiteUrl: text(row.websiteUrl),
      productUrls: json<string[]>(row.productUrlsJson, []),
      socialUrls: json<string[]>(row.socialUrlsJson, []),
      updateSourceUrls: json<{ url: string }[]>(row.updateSourceUrlsJson, []).map((source) => source.url),
    }),
    validatedFields: json<CiCompany["validatedFields"]>(row.validatedFieldsJson, []),
    isSelf: Number(row.isSelf ?? 0) === 1,
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

function mapCompanySuggestion(row: Row): CiCompanyFieldSuggestion {
  return {
    id: String(row.id),
    scanId: text(row.scanId),
    proposalRunId: text(row.proposalRunId),
    companyId: String(row.companyId),
    fieldName: String(row.fieldName) as CiCompanyFieldSuggestion["fieldName"],
    operation: String(row.operation) as CiCompanyFieldSuggestion["operation"],
    suggestedValue: json<string | string[]>(row.suggestedValueJson, ""),
    confidence: number(row.confidence),
    rationale: String(row.rationale),
    evidenceReferences: json(row.evidenceReferencesJson, []),
    status: String(row.status) as CiCompanyFieldSuggestion["status"],
    rejectionReason: text(row.rejectionReason) as CiCompanyFieldSuggestion["rejectionReason"],
    reviewedAt: text(row.reviewedAt),
    appliedAt: text(row.appliedAt),
    createdAt: String(row.createdAt),
  };
}

function mapKnowledgeCandidate(row: Row): CiCompanyKnowledgeCandidate {
  return {
    id: String(row.id),
    scanId: String(row.scanId),
    companyId: String(row.companyId),
    topic: String(row.topic) as CiCompanyKnowledgeCandidate["topic"],
    statement: String(row.statement),
    confidence: number(row.confidence),
    rationale: String(row.rationale),
    evidenceReferences: json(row.evidenceReferencesJson, []),
    status: String(row.status) as CiCompanyKnowledgeCandidate["status"],
    rejectionReason: text(row.rejectionReason) as CiCompanyKnowledgeCandidate["rejectionReason"],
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
    researchTopics: json<string[]>(row.researchTopicsJson, []),
    evidence: [],
    suggestions: [],
    knowledgeCandidates: [],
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
    started_at AS startedAt, completed_at AS completedAt,
    research_topics_json AS researchTopicsJson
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
    companyStatus: text(row.companyStatus) as CiCompany["status"] | undefined,
    sourceType: String(row.sourceType),
    label: String(row.label),
    url: String(row.url),
    canonicalUrl: String(row.canonicalUrl),
    enabled: Boolean(row.enabled),
    isOfficialSource: Boolean(row.isOfficialSource),
    cadenceHours: number(row.cadenceHours, 168),
    etag: text(row.etag),
    lastModified: text(row.lastModified),
    lastCheckedAt: text(row.lastCheckedAt),
    nextDueAt: text(row.nextDueAt),
    latestStatus: String(row.latestStatus),
    enabledBeforeArchive:
      row.enabledBeforeArchive == null ? null : Boolean(row.enabledBeforeArchive),
    statusBeforeArchive: text(row.statusBeforeArchive),
    reliabilityGrade: text(row.reliabilityGrade),
    gradeOverride: text(row.gradeOverride),
    registerNote: text(row.registerNote),
    monitoringState: (text(row.monitoringState) ?? "monitor") as CiSource["monitoringState"],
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
    archivedAt: text(row.archivedAt),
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
    isOfficialSource: Boolean(row.isOfficialSource),
    companyStatus: text(row.companyStatus) as CiCompany["status"] | undefined,
    reviewedAt: text(row.reviewedAt),
    profileLinkedAt: text(row.profileLinkedAt),
  };
}

function mapInsight(row: Row): CiInsight {
  return {
    companyCategory: (text(row.companyCategory) ?? "competitor") as CiCompany["category"],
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
    effectiveDate: text(row.effectiveDate),
    jurisdiction: text(row.jurisdiction),
    applicability: text(row.applicability),
    complianceType: text(row.complianceType) as CiInsight["complianceType"],
    detectedLanguage: text(row.detectedLanguage),
  };
}

const evidenceSelect = `
  SELECT e.id, e.company_id AS companyId, c.name AS companyName,
    e.source_id AS sourceId, e.version_number AS versionNumber, e.title,
    e.original_url AS originalUrl, e.canonical_url AS canonicalUrl,
    e.media_type AS mediaType, e.published_at AS publishedAt,
    e.retrieved_at AS retrievedAt, e.normalized_hash AS normalizedHash,
    e.is_official_source AS isOfficialSource,
    e.duplicate_of_id AS duplicateOfId, (SELECT ar.archived_at FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id) AS archivedAt,
    e.previous_evidence_id AS previousEvidenceId, c.status AS companyStatus,
    ws.reviewed_at AS reviewedAt, ws.profile_linked_at AS profileLinkedAt,
    (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id
      ORDER BY pr.started_at DESC LIMIT 1) AS processingStatus,
    (SELECT GROUP_CONCAT(t.label, '||')
      FROM ci_evidence_classifications ec
      JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
      WHERE ec.evidence_id = e.id) AS categories
  FROM ci_evidence e
  JOIN ci_companies c ON c.id = e.company_id
  LEFT JOIN ci_evidence_workflow_state ws ON ws.evidence_id = e.id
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
    i.generated_at AS generatedAt, c.category AS companyCategory, a.provider_id AS providerId,
    a.model_id AS modelId, a.policy_version AS policyVersion, a.task_id AS taskId,
    i.effective_date AS effectiveDate, i.jurisdiction, i.applicability,
    i.compliance_type AS complianceType, i.detected_language AS detectedLanguage
  FROM ci_insights i
  JOIN ci_companies c ON c.id = i.company_id
  JOIN ci_analyses a ON a.id = i.analysis_id
  JOIN ci_evidence ev ON ev.id = a.evidence_id AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = ev.id)
`;

function mapOperation(row: Row): CiOperation {
  return {
    id: String(row.id),
    operationType: String(row.operationType),
    parentOperationId: text(row.parentOperationId),
    correlationKey: text(row.correlationKey),
    retryOfId: text(row.retryOfId),
    companyId: text(row.companyId),
    companyName: text(row.companyName),
    companyStatus: text(row.companyStatus) as CiOperation["companyStatus"],
    sourceId: text(row.sourceId),
    evidenceId: text(row.evidenceId),
    scanId: text(row.scanId),
    analysisId: text(row.analysisId),
    proposalId: text(row.proposalId),
    briefId: text(row.briefId),
    state: String(row.state) as CiOperation["state"],
    stage: String(row.stage),
    completedUnits: number(row.completedUnits),
    totalUnits: row.totalUnits == null ? null : number(row.totalUnits),
    message: String(row.message),
    safeErrorCode: text(row.safeErrorCode),
    retryable: Boolean(row.retryable),
    attemptCount: number(row.attemptCount),
    initiator: String(row.initiator),
    createdAt: String(row.createdAt),
    startedAt: text(row.startedAt),
    heartbeatAt: text(row.heartbeatAt),
    completedAt: text(row.completedAt),
    resultRoute: text(row.resultRoute),
    resolvedByOperationId: text(row.resolvedByOperationId),
  };
}

const operationSelect = `
  SELECT o.id, o.operation_type AS operationType,
    o.parent_operation_id AS parentOperationId,
    o.correlation_key AS correlationKey, o.retry_of_id AS retryOfId,
    o.company_id AS companyId, c.name AS companyName, c.status AS companyStatus,
    o.source_id AS sourceId, o.evidence_id AS evidenceId,
    o.scan_id AS scanId, o.analysis_id AS analysisId,
    o.proposal_id AS proposalId, o.brief_id AS briefId,
    o.state, o.stage, o.completed_units AS completedUnits,
    o.total_units AS totalUnits, o.message,
    o.safe_error_code AS safeErrorCode, o.retryable,
    o.attempt_count AS attemptCount, o.initiator,
    o.created_at AS createdAt, o.started_at AS startedAt,
    o.heartbeat_at AS heartbeatAt, o.completed_at AS completedAt,
    o.result_route AS resultRoute,
    o.resolved_by_operation_id AS resolvedByOperationId
  FROM ci_operations o
  LEFT JOIN ci_companies c ON c.id = o.company_id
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
  isOfficialSource?: boolean;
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

const STALE_PROFILE_SCAN_MINUTES = 20;

export class D1CompetitiveIntelligenceRepository {
  constructor(readonly db: D1Database = workspaceDb()) {}

  private async readPage(select: string, where: string[], values: unknown[], order: string, options: PageOptions, defaultLimit: number, maxLimit: number): Promise<ResultPage<Row>> {
    const limit = Math.min(maxLimit, Math.max(1, Math.floor(options.limit ?? defaultLimit)));
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const filtered = `${select} WHERE ${where.join(" AND ")}`;
    const [count, result] = await Promise.all([
      this.db.prepare(`SELECT COUNT(*) AS total FROM (${filtered})`).bind(...values).first<{ total: number }>(),
      this.db.prepare(`${filtered} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...values, limit, offset).all<Row>(),
    ]);
    if (!count) throw new Error("Result count could not be loaded.");
    return { items: result.results, total: count.total, limit, offset };
  }

  private signalRepository?: D1SignalRepository;
  /** Signals, buying stage and the feedback reads (migration 0031). */
  get signals(): D1SignalRepository {
    this.signalRepository ??= new D1SignalRepository(this.db, this);
    return this.signalRepository;
  }

  private namedThingRepository?: D1NamedThingRepository;
  /** Names a company gives its products and projects, and where they were read (migration 0065). */
  get namedThings(): D1NamedThingRepository {
    this.namedThingRepository ??= new D1NamedThingRepository(this.db);
    return this.namedThingRepository;
  }

  private entityRepository?: D1EntityRepository;
  /** Partners and links from changes to products and partners (migration 0055). */
  get entities(): D1EntityRepository {
    this.entityRepository ??= new D1EntityRepository(this.db);
    return this.entityRepository;
  }

  private geoRepository?: D1GeoRepository;
  /** Geo affinities, regulation territories, language and translations (migration 0060). */
  get geo(): D1GeoRepository {
    this.geoRepository ??= new D1GeoRepository(this.db);
    return this.geoRepository;
  }

  private pageStructureRepository?: D1PageStructureRepository;
  /** Derived page structure, shadow mode (migration 0047). */
  get pageStructures(): D1PageStructureRepository {
    this.pageStructureRepository ??= new D1PageStructureRepository(this.db);
    return this.pageStructureRepository;
  }

  /** Observes a stored evidence row; never throws and never affects ingestion. */
  async recordPageStructureShadow(evidence: EvidenceInsert) {
    // The page's own publication date is read at the same moment; either step failing leaves capture untouched.
    await recordEvidenceDate(this.db, evidence);
    return recordPageStructureShadow(this.pageStructures, evidence, evidence.retrievedAt);
  }

  /**
   * Dated items per place for one company: items listed on listing pages (blog roots, newsrooms,
   * release notes) and evidence with a publication date, each with when its place was last
   * fetched. Read-only input for lib/competitive-intelligence/company-cadence.ts.
   */
  async listPublishingRows(companyId: string): Promise<PublishingRow[]> {
    const lastCheck = (address: string) => `(
      SELECT MAX(c.checked_at) FROM ci_source_checks c JOIN ci_sources watched ON watched.id = c.source_id
      WHERE watched.company_id = ? AND watched.canonical_url = ${address} AND c.status IN ('unchanged','captured'))`;
    const listing = (await tableExists(this.db, "ci_page_items") && await tableExists(this.db, "ci_page_structures"))
      ? `SELECT s.canonical_url AS section, i.title AS item, i.date_iso AS date, ${lastCheck("s.canonical_url")} AS checkedAt
         FROM ci_page_items i JOIN ci_page_structures s ON s.evidence_id = i.evidence_id
         WHERE s.company_id = ? AND s.canonical_url IS NOT NULL AND i.date_iso IS NOT NULL
         UNION ALL `
      : "";
    const result = await this.db.prepare(`${listing}
      SELECT COALESCE(k.canonical_url, e.canonical_url) AS section, e.title AS item, substr(e.published_at, 1, 10) AS date,
        ${lastCheck("COALESCE(k.canonical_url, e.canonical_url)")} AS checkedAt
      FROM ci_evidence e LEFT JOIN ci_sources k ON k.id = e.source_id
      WHERE e.company_id = ? AND e.published_at IS NOT NULL AND e.duplicate_of_id IS NULL
        AND COALESCE(k.canonical_url, e.canonical_url) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
    `).bind(...(listing ? [companyId, companyId, companyId, companyId] : [companyId, companyId])).all<Row>();
    return result.results.map((row) => ({
      section: String(row.section), item: String(row.item ?? ""), date: String(row.date), checkedAt: typeof row.checkedAt === "string" ? row.checkedAt : null,
    }));
  }

  /** Observes how a new version differs from the previous one; never throws and never affects ingestion. */
  recordEvidenceChangeShadow(evidence: EvidenceInsert) {
    return recordEvidenceChangeShadow(this.db, evidence, evidence.retrievedAt);
  }

  /** Records the evidence's language and geo affinities (migration 0060); never throws and never affects ingestion. */
  recordGeoShadow(evidence: EvidenceInsert) {
    return recordGeoShadow(this.db, evidence, evidence.retrievedAt);
  }

  /** Stores offices and legal entities found by a company scan (migration 0060); never throws and never affects the scan. */
  async recordCompanyPresence(company: { id: string; name: string; legalEntities: string[] }, documents: Array<{ url: string; text: string }>, now: string) {
    try {
      if (!geoLayerEnabled()) return false;
      const found = extractCompanyPresence({ companyName: company.name, legalEntities: company.legalEntities, documents });
      await this.geo.saveCompanyPresence(company.id, found, now, { prune: documents.length > 0 });
      return true;
    } catch {
      return false;
    }
  }

  async getDashboard() {
    const [counts, latestCheck, categoriesResult, recentEvidence, insights] =
      await Promise.all([
        this.db.prepare(`
          SELECT
            (SELECT COUNT(*) FROM ci_companies WHERE status = 'active') AS activeCompanies,
            (SELECT COUNT(*) FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
              WHERE s.enabled = 1 AND c.status = 'active') AS activeSources,
            (SELECT COUNT(*) FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id
              WHERE c.status = 'active' AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)) AS evidenceCount,
            (SELECT COUNT(*) FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id
              WHERE c.status = 'active' AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id) AND e.retrieved_at >= datetime('now', '-7 days')) AS recentEvidence,
            (SELECT COUNT(*) FROM ci_insights i JOIN ci_companies c ON c.id = i.company_id
              WHERE i.status = 'active' AND i.archived_at IS NULL AND c.status = 'active') AS activeInsights,
            (SELECT COUNT(*) FROM ci_operational_issues oi JOIN ci_companies c ON c.id = oi.company_id
              WHERE oi.status = 'open' AND oi.issue_type IN ('analysis','profile_extraction')
                AND c.status = 'active') AS unresolvedAnalyses,
            (SELECT COUNT(*) FROM ci_operational_issues oi JOIN ci_companies c ON c.id = oi.company_id
              WHERE oi.status = 'open' AND oi.issue_type = 'source'
                AND c.status = 'active') AS sourceIssues,
            (SELECT COUNT(*) FROM ci_operational_issues oi JOIN ci_companies c ON c.id = oi.company_id
              WHERE oi.status = 'open' AND oi.issue_type = 'scan'
                AND c.status = 'active') AS scanIssues,
            (SELECT COUNT(*) FROM ci_company_profile_scan_runs r JOIN ci_companies c ON c.id = r.company_id
              WHERE r.status = 'pending_review' AND c.status = 'active')
              + (SELECT COUNT(*) FROM ci_profile_proposal_runs p JOIN ci_companies c ON c.id = p.company_id
                 WHERE p.status = 'pending_review' AND c.status = 'active') AS awaitingReviews
        `).first<Row>(),
        this.db.prepare(`
          SELECT sc.checked_at AS checkedAt, sc.status AS status
          FROM ci_source_checks sc
          JOIN ci_sources s ON s.id = sc.source_id
          JOIN ci_companies c ON c.id = s.company_id
          WHERE c.status = 'active'
          ORDER BY checked_at DESC LIMIT 1
        `).first<Row>(),
        this.db.prepare(`
          SELECT t.label, COUNT(*) AS count
          FROM ci_evidence_classifications ec
          JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
          JOIN ci_evidence e ON e.id = ec.evidence_id
          JOIN ci_companies c ON c.id = e.company_id
          WHERE c.status = 'active' AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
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
      scanIssues: number(counts?.scanIssues),
      awaitingReviews: number(counts?.awaitingReviews),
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
          (SELECT MAX(sc.checked_at) FROM ci_source_checks sc
            JOIN ci_sources s ON s.id = sc.source_id
            JOIN ci_companies c ON c.id = s.company_id
            WHERE sc.status IN ('captured','unchanged') AND c.status = 'active') AS lastCheck,
          (SELECT COUNT(*) FROM ci_operational_issues oi
            JOIN ci_companies c ON c.id = oi.company_id
            WHERE oi.status = 'open' AND c.status = 'active') AS unresolved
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

  async listCompanies(options: {
    includeArchived?: boolean;
    category?: CiCompany["category"];
  } = {}) {
    const where: string[] = [];
    const values: unknown[] = [];
    if (!options.includeArchived) where.push("status = 'active'");
    const category = options.category;
    if (category) {
      where.push("category = ?");
      values.push(category);
    }
    const result = await this.db.prepare(`
      SELECT id, name, slug, legal_entities_json AS legalEntitiesJson,
        aliases_json AS aliasesJson, owned_domains_json AS ownedDomainsJson, name_shared AS nameShared,
        website_url AS websiteUrl, product_urls_json AS productUrlsJson,
        social_urls_json AS socialUrlsJson, data_sources_json AS dataSourcesJson, notes, status,
        category, website_validated_at AS websiteValidatedAt,
        logo_url AS logoUrl, logo_source AS logoSource,
        logo_updated_at AS logoUpdatedAt, recognition_state AS recognitionState,
        scan_state AS scanState, organisation_type AS organisationType,
        relationships_json AS relationshipsJson,
        update_source_urls_json AS updateSourceUrlsJson,
        validated_fields_json AS validatedFieldsJson, is_self AS isSelf,
        created_at AS createdAt, updated_at AS updatedAt
      FROM ci_companies
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, name
    `).bind(...values).all<Row>();
    return result.results.map(mapCompany);
  }

  async countActiveCompanies(category?: CiCompany["category"]) {
    const row = await this.db.prepare(
      `SELECT COUNT(*) AS count FROM ci_companies WHERE status = 'active'${category ? " AND category = ?" : ""}`,
    ).bind(...(category ? [category] : [])).first<Row>();
    return number(row?.count);
  }

  async countActiveCompaniesByCategory() {
    const result = await this.db.prepare(`
      SELECT category, COUNT(*) AS count FROM ci_companies
      WHERE status = 'active' GROUP BY category
    `).all<Row>();
    return {
      competitor: number(result.results.find((row) => row.category === "competitor")?.count),
      industry_governance: number(result.results.find((row) => row.category === "industry_governance")?.count),
    };
  }

  async getCompany(id: string) {
    const row = await this.db.prepare(`
      SELECT id, name, slug, legal_entities_json AS legalEntitiesJson,
        aliases_json AS aliasesJson, owned_domains_json AS ownedDomainsJson, name_shared AS nameShared,
        website_url AS websiteUrl, product_urls_json AS productUrlsJson,
        social_urls_json AS socialUrlsJson, data_sources_json AS dataSourcesJson, notes, status,
        category, website_validated_at AS websiteValidatedAt,
        logo_url AS logoUrl, logo_source AS logoSource,
        logo_updated_at AS logoUpdatedAt, recognition_state AS recognitionState,
        scan_state AS scanState, organisation_type AS organisationType,
        relationships_json AS relationshipsJson,
        update_source_urls_json AS updateSourceUrlsJson,
        validated_fields_json AS validatedFieldsJson, is_self AS isSelf,
        created_at AS createdAt, updated_at AS updatedAt
      FROM ci_companies WHERE id = ? LIMIT 1
    `).bind(id).first<Row>();
    return row ? mapCompany(row) : null;
  }

  async createCompany(input: CiCompany) {
    enforceActiveOrganisationLimit(
      input.category,
      await this.countActiveCompanies(input.category),
    );
    try {
      await this.db.prepare(`
        INSERT INTO ci_companies (
          id, name, slug, legal_entities_json, website_url,
          product_urls_json, social_urls_json, notes, status, category,
          website_validated_at, logo_url, logo_source, logo_updated_at,
          recognition_state, scan_state, organisation_type, relationships_json,
          update_source_urls_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        input.category,
        input.websiteValidatedAt,
        input.logoUrl,
        input.logoSource,
        input.logoUpdatedAt,
        input.recognitionState,
        input.scanState,
        input.organisationType,
        JSON.stringify(input.relationships),
        JSON.stringify(input.updateSources),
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
    const company = status === "active" ? await this.getCompany(id) : null;
    if (status === "active" && company) {
      enforceActiveOrganisationLimit(
        company.category,
        await this.countActiveCompanies(company.category),
      );
    }
    const sourceTransition = status === "archived"
      ? this.db.prepare(`
          UPDATE ci_sources SET
            enabled_before_archive = COALESCE(enabled_before_archive, enabled),
            status_before_archive = COALESCE(status_before_archive, latest_status),
            enabled = 0,
            latest_status = 'suspended_archived',
            updated_at = ?
          WHERE company_id = ?
        `).bind(now, id)
      : this.db.prepare(`
          UPDATE ci_sources SET
            enabled = COALESCE(enabled_before_archive, enabled),
            latest_status = COALESCE(status_before_archive, latest_status),
            enabled_before_archive = NULL,
            status_before_archive = NULL,
            updated_at = ?
          WHERE company_id = ?
        `).bind(now, id);
    await this.db.batch([
      this.db.prepare(
        "UPDATE ci_companies SET status = ?, updated_at = ? WHERE id = ?",
      ).bind(status, now, id),
      sourceTransition,
    ]);
  }

  // ---- Archive: one rule for every entity (see archive.ts) ----

  private foreignKeys?: Promise<ForeignKey[]>;

  private loadForeignKeys(): Promise<ForeignKey[]> {
    this.foreignKeys ??= (async () => {
      const tables = await this.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'ci_%'").all<Row>();
      const lists = await this.db.batch(tables.results.map((table) => this.db.prepare(`PRAGMA foreign_key_list('${String(table.name)}')`)));
      return lists.flatMap((list, index) => (list.results as Row[]).map((fk) => ({
        child: String(tables.results[index].name),
        column: String(fk.from),
        parent: String(fk.table),
        parentColumn: fk.to == null ? "id" : String(fk.to),
      })));
    })().catch((error) => {
      this.foreignKeys = undefined;
      throw error;
    });
    return this.foreignKeys;
  }

  private async cascadeDelete(table: string, ids: string[]) {
    const statements = buildCascadeDelete(await this.loadForeignKeys(), table, ids);
    // Evidence may only be deleted while archived (see migration 0023), so a company purge archives its rows first.
    const list = ids.map((id) => `'${id}'`).join(",");
    const purgesEvidence = table === "ci_companies";
    await this.db.batch([
      ...(purgesEvidence ? [this.db.prepare(`INSERT OR IGNORE INTO ci_evidence_archive (evidence_id, archived_at) SELECT id, datetime('now') FROM ci_evidence WHERE company_id IN (${list})`)] : []),
      ...statements.map((sql) => this.db.prepare(sql)),
      ...(purgesEvidence ? [this.db.prepare("DELETE FROM ci_evidence_archive WHERE evidence_id NOT IN (SELECT id FROM ci_evidence)")] : []),
    ]);
  }

  async archiveEntity(entity: ArchiveEntity, id: string, now: string, extra: { text?: string } = {}) {
    if (entity === "company") return this.updateCompanyStatus(id, "archived", now);
    if (entity === "evidence") {
      await this.archiveEvidence(id, now);
      return;
    }
    if (entity === "statement") {
      const evidenceId = evidenceIdOf(id);
      if (!evidenceId) throw new CiValidationError("Statement not found.", "STATEMENT_NOT_FOUND", 404);
      await this.db.prepare(`
        INSERT INTO ci_statement_dismissals (statement_id, evidence_id, text, archived_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(statement_id) DO UPDATE SET archived_at = excluded.archived_at, deleted_at = NULL
      `).bind(id, evidenceId, extra.text ?? "", now).run();
      return;
    }
    const table = entity === "insight" ? "ci_insights" : "ci_briefs";
    await this.db.prepare(`UPDATE ${table} SET archived_at = COALESCE(archived_at, ?) WHERE id = ?`).bind(now, id).run();
  }

  async restoreEntity(entity: ArchiveEntity, id: string, now: string) {
    if (entity === "company") return this.updateCompanyStatus(id, "active", now);
    if (entity === "evidence") {
      await this.restoreEvidence(id);
      return;
    }
    if (entity === "statement") {
      await this.db.prepare("DELETE FROM ci_statement_dismissals WHERE statement_id = ? AND deleted_at IS NULL").bind(id).run();
      return;
    }
    const table = entity === "insight" ? "ci_insights" : "ci_briefs";
    await this.db.prepare(`UPDATE ${table} SET archived_at = NULL WHERE id = ?`).bind(id).run();
  }

  /** Permanent removal. Only items already in the archive can be deleted. */
  async deleteArchivedEntity(entity: ArchiveEntity, id: string, now: string) {
    const archived = (await this.listArchived(entity)).some((item) => item.id === id);
    if (!archived) throw new CiValidationError("Only archived items can be permanently deleted.", "NOT_ARCHIVED", 409);
    if (entity === "statement") {
      // Statements are derived from evidence, so deletion is a tombstone that keeps them out of every view.
      await this.db.prepare("UPDATE ci_statement_dismissals SET deleted_at = ? WHERE statement_id = ?").bind(now, id).run();
      return;
    }
    if (entity === "evidence") {
      // Evidence has its own guarded path: it refuses items other versions or company facts still depend on.
      if (!await this.deleteArchivedEvidence(id)) throw new CiValidationError("Only archived items can be permanently deleted.", "NOT_ARCHIVED", 409);
      return;
    }
    const table = { company: "ci_companies", insight: "ci_insights", brief: "ci_briefs" }[entity];
    await this.cascadeDelete(table, [id]);
  }

  async listArchived(entity: ArchiveEntity, options: { category?: "competitor" | "industry_governance" } = {}): Promise<ArchivedItem[]> {
    // Every query joins the owning company as `c`; the optional category scopes Regulators vs competitors.
    const scope = options.category ? "AND c.category = ?" : "";
    const queries: Record<ArchiveEntity, string> = {
      company: `SELECT c.id, c.name AS title, NULL AS companyName, c.updated_at AS archivedAt FROM ci_companies c
        WHERE c.status = 'archived' ${scope} ORDER BY c.updated_at DESC`,
      evidence: `SELECT e.id, e.title, c.name AS companyName, ar.archived_at AS archivedAt
        FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id
        JOIN ci_evidence_archive ar ON ar.evidence_id = e.id
        WHERE 1 = 1 ${scope} ORDER BY ar.archived_at DESC LIMIT 500`,
      statement: `SELECT d.statement_id AS id, d.text AS title, c.name AS companyName, d.archived_at AS archivedAt
        FROM ci_statement_dismissals d JOIN ci_evidence e ON e.id = d.evidence_id
        JOIN ci_companies c ON c.id = e.company_id WHERE d.deleted_at IS NULL ${scope} ORDER BY d.archived_at DESC LIMIT 500`,
      insight: `SELECT i.id, i.title, c.name AS companyName, i.archived_at AS archivedAt
        FROM ci_insights i JOIN ci_companies c ON c.id = i.company_id
        WHERE i.archived_at IS NOT NULL ${scope} ORDER BY i.archived_at DESC LIMIT 500`,
      brief: `SELECT b.id, b.title, c.name AS companyName, b.archived_at AS archivedAt
        FROM ci_briefs b JOIN ci_companies c ON c.id = b.company_id
        WHERE b.archived_at IS NOT NULL ${scope} ORDER BY b.archived_at DESC LIMIT 500`,
    };
    const statement = this.db.prepare(queries[entity]);
    const result = await (options.category ? statement.bind(options.category) : statement).all<Row>();
    return result.results.map((row) => ({
      entity,
      id: String(row.id),
      title: String(row.title),
      companyName: text(row.companyName),
      archivedAt: text(row.archivedAt),
    }));
  }

  /** Statement ids a person dismissed or deleted; derivation leaves these out. */
  async listDismissedStatementIds(evidenceIds: string[]): Promise<Set<string>> {
    if (!evidenceIds.length) return new Set();
    const result = await this.db.prepare(
      "SELECT statement_id AS id FROM ci_statement_dismissals WHERE evidence_id IN (SELECT value FROM json_each(?))",
    ).bind(JSON.stringify(evidenceIds)).all<Row>();
    return new Set(result.results.map((row) => String(row.id)));
  }

  async findCompanyDuplicate(input: { name: string; slug: string; websiteUrl: string | null }) {
    const domain = input.websiteUrl ? new URL(input.websiteUrl).hostname.toLowerCase().replace(/^www\./, "") : null;
    const row = await this.db.prepare(`
      SELECT id, name, status, website_url AS websiteUrl
      FROM ci_companies
      WHERE (slug = ? OR lower(trim(name)) = lower(trim(?)))
        OR (? IS NOT NULL AND (
          replace(lower(replace(replace(website_url, 'https://', ''), 'http://', '')), 'www.', '') LIKE ?
          OR replace(lower(replace(replace(website_url, 'https://', ''), 'http://', '')), 'www.', '') LIKE ?
        ))
      LIMIT 1
    `).bind(
      input.slug,
      input.name,
      domain,
      domain ? `${domain}/%` : null,
      domain ? `${domain}:%` : null,
    ).first<Row>();
    return row ? { id: String(row.id), name: String(row.name), status: String(row.status), websiteUrl: text(row.websiteUrl) } : null;
  }

  /** Marks one company as Self (or clears it with null). Atomic: the unique index allows only one. */
  async setSelfCompany(id: string | null) {
    const statements = [this.db.prepare("UPDATE ci_companies SET is_self = 0 WHERE is_self = 1")];
    if (id) statements.push(this.db.prepare("UPDATE ci_companies SET is_self = 1 WHERE id = ? AND status = 'active'").bind(id));
    await this.db.batch(statements);
  }

  /** Files table rows: every captured evidence version, newest first. Discovery lookups are hidden unless asked for. */
  async listDatasetFiles(options: PageOptions & { includeDiscovery?: boolean; archived?: boolean; attentionOnly?: boolean } = {}): Promise<DatasetFileRow[]> {
    return (await this.listDatasetFilesPage(options)).items;
  }

  async listDatasetFilesPage(options: PageOptions & { includeDiscovery?: boolean; archived?: boolean; attentionOnly?: boolean } = {}): Promise<ResultPage<DatasetFileRow>> {
    const where = ["c.status = 'active'", `${options.archived ? "EXISTS" : "NOT EXISTS"} (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)`];
    const values: unknown[] = [];
    restrictCompanies(where, values, "e.company_id", options.companyIds);
    if (!options.includeDiscovery) where.push(NOT_DISCOVERY);
    if (options.attentionOnly) where.push(`(${ERROR_PAGE_SQL} OR (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id ORDER BY pr.started_at DESC LIMIT 1) IN ('failed', 'running', 'pending', 'unresolved', 'pending_review') OR length(trim(e.normalized_content)) = 0 OR json_extract(e.metadata_json, '$.file.textReady') = 0)`);
    const page = await this.readPage(`
      SELECT e.id, e.title, e.company_id AS companyId, c.name AS companyName,
        e.retrieved_at AS retrievedAt, e.published_at AS publishedAt,
        e.metadata_json AS metadataJson, length(trim(e.normalized_content)) > 0 AS hasText, substr(e.normalized_content, 1, 2100) AS contentHead,
        (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id
          ORDER BY pr.started_at DESC LIMIT 1) AS processingStatus,
        (SELECT GROUP_CONCAT(l.label, '||') FROM ci_evidence_labels l WHERE l.evidence_id = e.id) AS labels,
        (SELECT s.url FROM ci_sources s WHERE s.id = e.source_id) AS sourceUrl
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id
    `, where, values, "e.retrieved_at DESC, e.id", options, 200, 500);
    const rows: DatasetFileRow[] = [];
    for (const row of page.items) {
      const metadata = json<{ acquisition?: string; emailId?: string; file?: { name?: string; type?: string; textReady?: boolean } }>(row.metadataJson, {});
      const type = metadata.file?.type === "pdf" || metadata.file?.type === "pptx" || metadata.file?.type === "md" ? metadata.file.type : metadata.file?.type === "eml" || metadata.emailId || metadata.acquisition === "email_intelligence_extraction" ? "eml" : "web";
      const processing = text(row.processingStatus);
      const labels = text(row.labels) ? String(row.labels).split("||") : [];
      const errorPage = looksLikeErrorPage({ title: String(row.title), text: String(row.contentHead ?? ""), labels }) !== null;
      const status = filePreparationStatus(processing, Boolean(row.hasText) && metadata.file?.textReady !== false, errorPage);
      rows.push({
        id: String(row.id),
        // A captured page with no real title ("Untitled source") is named by its address, so it can be traced back.
        name: type === "web" && text(row.sourceUrl) ? descriptiveTitle(String(row.title), String(row.sourceUrl)) : String(row.title),
        originalName: metadata.file?.name,
        type,
        companyId: String(row.companyId),
        companyName: String(row.companyName),
        status,
        labels,
        date: text(row.publishedAt) ?? String(row.retrievedAt).slice(0, 10),
        needsAttention: status !== "Text ready",
      });
    }
    return { ...page, items: rows };
  }

  /** Evidence text for statement derivation: active companies, exact duplicates and discovery lookups left out. */
  async listStatementSources(options: PageOptions & { evidenceIds?: string[] } = {}): Promise<StatementSource[]> {
    return (await this.listStatementSourcesPage(options)).items;
  }

  async listStatementSourcesPage(options: PageOptions & { evidenceIds?: string[] } = {}): Promise<ResultPage<StatementSource>> {
    const where = ["c.status = 'active'", "e.duplicate_of_id IS NULL", "NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)", NOT_BACKGROUND_DISCOVERY, `NOT ${ERROR_PAGE_SQL}`];
    const values: unknown[] = [];
    restrictCompanies(where, values, "e.company_id", options.companyIds);
    if (options.evidenceIds !== undefined) {
      where.push("e.id IN (SELECT value FROM json_each(?))");
      values.push(JSON.stringify(options.evidenceIds));
    }
    const page = await this.readPage(`
      SELECT e.id, e.company_id AS companyId, c.name AS companyName, e.title,
        substr(e.normalized_content, 1, 30000) AS content, e.metadata_json AS metadataJson
      FROM ci_evidence e JOIN ci_companies c ON c.id = e.company_id
    `, where, values, "e.retrieved_at DESC, e.id", options, 60, 200);
    return { ...page, items: page.items.map((row) => ({ id: String(row.id), companyId: String(row.companyId), companyName: String(row.companyName), title: String(row.title), content: String(row.content ?? "") })) };
  }

  /** Live (not archived) files reduced to the keys duplicate detection compares. */
  async listDuplicateKeys(limit = 500): Promise<DuplicateKey[]> {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, title, published_at AS publishedAt, retrieved_at AS retrievedAt,
        metadata_json AS metadataJson, substr(normalized_content, 1, 6000) AS content
      FROM ci_evidence e WHERE NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id) AND duplicate_of_id IS NULL
      ORDER BY retrieved_at DESC LIMIT ?
    `).bind(Math.min(1000, Math.max(1, limit))).all<Row>();
    return result.results.map((row) => {
      const file = json<{ file?: { sender?: string | null } }>(row.metadataJson, {}).file;
      return {
        id: String(row.id),
        companyId: String(row.companyId),
        title: String(row.title),
        sender: file?.sender ?? null,
        date: (text(row.publishedAt) ?? String(row.retrievedAt)).slice(0, 10),
        key: contentKey(String(row.content ?? "")),
      };
    });
  }

  async listRegulatorSettings(): Promise<Map<string, CiRegulatorSettings>> {
    const result = await this.db.prepare(`
      SELECT company_id AS companyId, short_code AS shortCode, jurisdiction, scan_cadence AS scanCadence,
        last_scheduled_run_at AS lastScheduledRunAt, last_scheduled_run_summary AS lastScheduledRunSummary
      FROM ci_regulator_settings
    `).all<Row>();
    return new Map(result.results.map((row) => [String(row.companyId), {
      companyId: String(row.companyId),
      shortCode: text(row.shortCode),
      jurisdiction: text(row.jurisdiction),
      scanCadence: isScanCadence(row.scanCadence) ? row.scanCadence : "off",
      lastScheduledRunAt: text(row.lastScheduledRunAt),
      lastScheduledRunSummary: text(row.lastScheduledRunSummary),
    }]));
  }

  /** Saves display fields and cadence; the scheduler's own run record is left untouched. */
  async saveRegulatorSettings(companyId: string, input: { shortCode: string | null; jurisdiction: string | null; scanCadence: ScanCadence }, now: string) {
    await this.db.prepare(`
      INSERT INTO ci_regulator_settings (company_id, short_code, jurisdiction, scan_cadence, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(company_id) DO UPDATE SET short_code = excluded.short_code, jurisdiction = excluded.jurisdiction,
        scan_cadence = excluded.scan_cadence, updated_at = excluded.updated_at
    `).bind(companyId, input.shortCode, input.jurisdiction, input.scanCadence, now).run();
  }

  /** Marks a regulator as handled by the scheduler at `at`, whatever the outcome, so one failure cannot retry every day. */
  async recordScheduledRun(companyId: string, at: string, summary: string) {
    await this.db.prepare(`
      INSERT INTO ci_regulator_settings (company_id, scan_cadence, last_scheduled_run_at, last_scheduled_run_summary, updated_at)
      VALUES (?, 'off', ?, ?, ?)
      ON CONFLICT(company_id) DO UPDATE SET last_scheduled_run_at = excluded.last_scheduled_run_at,
        last_scheduled_run_summary = excluded.last_scheduled_run_summary
    `).bind(companyId, at, summary, at).run();
  }

  /** Dates of a regulator's past updates (published, else retrieved), for the Automatic cadence. */
  async listRegulatorUpdateDates(): Promise<Map<string, string[]>> {
    const result = await this.db.prepare(`
      SELECT e.company_id AS companyId, COALESCE(e.published_at, e.retrieved_at) AS at
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id AND c.category = 'industry_governance' AND c.status = 'active'
      WHERE e.duplicate_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
    `).all<Row>();
    const dates = new Map<string, string[]>();
    for (const row of result.results) {
      const key = String(row.companyId);
      dates.set(key, [...(dates.get(key) ?? []), String(row.at)]);
    }
    return dates;
  }

  /** Captured emails dismissed before they became evidence; import never offers them again. */
  async dismissImport(emailId: string, now: string) {
    await this.db.prepare("INSERT OR IGNORE INTO ci_dismissed_imports (email_id, dismissed_at) VALUES (?, ?)").bind(emailId, now).run();
  }

  /** Resolve only email IDs already authorized by the account-private capture repository. */
  async listImportedEmails(emailIds: string[]): Promise<Map<string, string>> {
    if (!emailIds.length) return new Map();
    const result = await this.db.prepare(`
      SELECT json_extract(metadata_json, '$.emailId') AS emailId, id
      FROM ci_evidence
      WHERE json_valid(metadata_json)
        AND json_extract(metadata_json, '$.emailId') IN (SELECT value FROM json_each(?))
      ORDER BY retrieved_at, id
    `).bind(JSON.stringify(emailIds)).all<Row>();
    return new Map(result.results.map((row) => [String(row.emailId), String(row.id)]));
  }

  async listDismissedImportIds(): Promise<Set<string>> {
    const result = await this.db.prepare("SELECT email_id AS emailId FROM ci_dismissed_imports").all<Row>();
    return new Set(result.results.map((row) => String(row.emailId)));
  }

  /** Dismiss: hide evidence from every analysis, list and export. Reversible until permanently deleted. */
  async archiveEvidence(id: string, now: string): Promise<boolean> {
    const result = await this.db.prepare("INSERT OR IGNORE INTO ci_evidence_archive (evidence_id, archived_at) SELECT id, ? FROM ci_evidence WHERE id = ?").bind(now, id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async restoreEvidence(id: string): Promise<boolean> {
    const result = await this.db.prepare("DELETE FROM ci_evidence_archive WHERE evidence_id = ?").bind(id).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  /** Permanent delete is only possible from the archive. Returns false for live or unknown evidence. */
  async isAssetReferenced(key: string): Promise<boolean> {
    const row = await this.db.prepare("SELECT 1 AS ok FROM ci_evidence WHERE metadata_json LIKE ? LIMIT 1").bind(`%"key":"${key}"%`).first<Row>();
    return Boolean(row);
  }

  async deleteArchivedEvidence(id: string): Promise<boolean> {
    const row = await this.db.prepare("SELECT 1 AS ok FROM ci_evidence_archive WHERE evidence_id = ?").bind(id).first<Row>();
    if (!row) return false;
    // Foreign keys are read from the schema, so tables added later are covered. Children go first.
    const tables = await this.db.prepare("PRAGMA table_list").all<Row>();
    const fkRows: Row[] = [];
    for (const table of tables.results) {
      const name = String(table.name);
      if (!/^ci_[a-z0-9_]+$/.test(name)) continue;
      const list = await this.db.prepare(`PRAGMA foreign_key_list(${name})`).all<Row>();
      for (const fk of list.results) fkRows.push({ child: name, parent: fk.table, column: fk.from });
    }
    const fks = { results: fkRows };
    const ident = (value: unknown) => String(value).replace(/[^A-Za-z0-9_]/g, "");
    const refs = (table: string) => fks.results.filter((fk) => ident(fk.parent) === table).map((fk) => ({ child: ident(fk.child), column: ident(fk.column) }));
    const statements: D1PreparedStatement[] = [];
    const purge = async (table: string, ids: string[], depth = 0): Promise<void> => {
      if (!ids.length || depth > 6) return;
      const marks = ids.map(() => "?").join(",");
      for (const ref of refs(table)) {
        if (ref.child === table) {
          // Evidence rows are immutable, so a file that other versions or copies point at cannot be removed.
          const dependents = await this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${ref.column} IN (${marks}) AND id NOT IN (${marks})`).bind(...ids, ...ids).first<Row>();
          if (number(dependents?.n) > 0) throw new CiValidationError("Other files are versions or copies of this one, so it cannot be deleted.", "EVIDENCE_HAS_DEPENDENTS", 409);
          continue;
        }
        const hasId = await this.db.prepare(`SELECT 1 AS ok FROM pragma_table_info('${ref.child}') WHERE name = 'id'`).first<Row>();
        if (hasId) {
          const children = await this.db.prepare(`SELECT id FROM ${ref.child} WHERE ${ref.column} IN (${marks})`).bind(...ids).all<Row>();
          await purge(ref.child, children.results.map((child) => String(child.id)), depth + 1);
        } else {
          statements.push(this.db.prepare(`DELETE FROM ${ref.child} WHERE ${ref.column} IN (${marks})`).bind(...ids));
        }
      }
      statements.push(this.db.prepare(`DELETE FROM ${table} WHERE id IN (${marks})`).bind(...ids));
    };
    // Company-profile facts that cite this evidence keep their provenance; deleting it would orphan them.
    for (const [table, column] of [["ci_profile_field_provenance", "evidence_id"], ["ci_company_knowledge_item_sources", "evidence_id"]] as const) {
      const used = await this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).bind(id).first<Row>().catch(() => null);
      if (number(used?.n) > 0) throw new CiValidationError("This file is the source of company profile facts, so it cannot be deleted. Keep it archived.", "EVIDENCE_IN_USE", 409);
    }
    await purge("ci_evidence", [id]);
    // The delete trigger allows removal only while the archive row exists, so it goes last.
    statements.push(this.db.prepare("DELETE FROM ci_evidence_archive WHERE evidence_id = ?").bind(id));
    await this.db.batch(statements);
    return true;
  }

  // ---- Context view, manual parts (migration 0026) ----
  async listPlacements(): Promise<{ companyId: string; x: number; y: number }[]> {
    const result = await this.db.prepare("SELECT company_id AS companyId, x, y FROM ci_positioning_placements").all<Row>();
    return result.results.map((row) => ({ companyId: String(row.companyId), x: number(row.x), y: number(row.y) }));
  }

  async savePlacement(companyId: string, x: number, y: number, now: string, mapKey?: string) {
    const result = await this.db.prepare(`
      INSERT INTO ci_positioning_placements (company_id, x, y, updated_at)
      SELECT ?, ?, ?, ? WHERE ${CURRENT_MAP_KEY_SQL} = ?
      ON CONFLICT(company_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at
    `).bind(companyId, x, y, now, mapKey ?? (await this.getPositioningAxes())!.mapKey).run();
    if (!result.meta.changes) throw new CiValidationError("The map axes changed. Reload before placing this company.", "POSITIONING_MAP_CHANGED", 409);
  }

  async clearPlacement(companyId: string, mapKey?: string) {
    const expected = mapKey ?? (await this.getPositioningAxes())!.mapKey;
    const results = await this.db.batch<Row>([
      this.db.prepare(`DELETE FROM ci_positioning_placements WHERE company_id = ? AND ${CURRENT_MAP_KEY_SQL} = ?`).bind(companyId, expected),
      this.db.prepare(`SELECT ${CURRENT_MAP_KEY_SQL} AS mapKey`),
    ]);
    if (results[1].results[0]?.mapKey !== expected) throw new CiValidationError("The map axes changed. Reload before removing this company.", "POSITIONING_MAP_CHANGED", 409);
  }

  async getPositioningAxes() {
    const row = await this.db.prepare("SELECT x_label AS xLabel, y_label AS yLabel, x_axis_slug AS xSlug, y_axis_slug AS ySlug, revision FROM ci_positioning_axes WHERE id = 1").first<Row>();
    const axes = row ? { xLabel: String(row.xLabel), yLabel: String(row.yLabel), xSlug: text(row.xSlug), ySlug: text(row.ySlug), revision: String(row.revision) } : { ...DEFAULT_AXES, xSlug: null, ySlug: null, revision: "legacy" };
    return { ...axes, mapKey: positioningMapKey(axes) };
  }

  async savePositioningAxes(xLabel: string, yLabel: string, now: string, expectedMapKey?: string, slugs: { xSlug: string; ySlug: string } | null = null) {
    const current = await this.getPositioningAxes();
    const expected = expectedMapKey ?? current.mapKey;
    const unchanged = current.xLabel === xLabel && current.yLabel === yLabel && current.xSlug === (slugs?.xSlug ?? null) && current.ySlug === (slugs?.ySlug ?? null);
    const revision = unchanged ? current.revision : crypto.randomUUID();
    const nextKey = positioningMapKey({ xLabel, yLabel, ...slugs, revision });
    const results = await this.db.batch([
      this.db.prepare(`DELETE FROM ci_positioning_placements WHERE ${CURRENT_MAP_KEY_SQL} = ? AND ? != ?`).bind(expected, expected, nextKey),
      this.db.prepare(`UPDATE ci_positioning_proposals SET state = 'rejected', rejection_reason = 'axes_changed', reviewed_at = ?
        WHERE state = 'proposed' AND ${CURRENT_MAP_KEY_SQL} = ? AND ? != ?`).bind(now, expected, expected, nextKey),
      this.db.prepare(`
        INSERT INTO ci_positioning_axes (id, x_label, y_label, x_axis_slug, y_axis_slug, updated_at, revision)
        SELECT 1, ?, ?, ?, ?, ?, ? WHERE ${CURRENT_MAP_KEY_SQL} = ?
        ON CONFLICT(id) DO UPDATE SET x_label = excluded.x_label, y_label = excluded.y_label,
          x_axis_slug = excluded.x_axis_slug, y_axis_slug = excluded.y_axis_slug, updated_at = excluded.updated_at, revision = excluded.revision
      `).bind(xLabel, yLabel, slugs?.xSlug ?? null, slugs?.ySlug ?? null, now, revision, expected),
    ]);
    if (!results[2].meta.changes) throw new CiValidationError("The map axes changed. Reload before changing them again.", "POSITIONING_MAP_CHANGED", 409);
    return nextKey;
  }

  async listThinkingPoints(): Promise<{ id: string; title: string; body: string }[]> {
    const result = await this.db.prepare("SELECT id, title, body FROM ci_thinking_points ORDER BY created_at DESC, id").all<Row>();
    return result.results.map((row) => ({ id: String(row.id), title: String(row.title), body: String(row.body) }));
  }

  async saveThinkingPoint(point: { id: string; title: string; body: string }, now: string) {
    await this.db.prepare(THINKING_POINT_UPSERT_SQL).bind(point.id, point.title, point.body, now, now).run();
  }

  async deleteThinkingPoint(id: string) {
    await this.db.prepare("DELETE FROM ci_thinking_points WHERE id = ?").bind(id).run();
  }

  /** Sentiment labels by statement key; unknown keys are simply absent. */
  async getStatementSentiments(keys: string[]): Promise<Record<string, SentimentRecord>> {
    const out: Record<string, SentimentRecord> = {};
    for (let index = 0; index < keys.length; index += 80) {
      const chunk = keys.slice(index, index + 80);
      const result = await this.db.prepare(
        `SELECT statement_key AS key, label, source, confidence FROM ci_statement_sentiment WHERE statement_key IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk).all<Row>();
      for (const row of result.results) {
        if (isSentiment(row.label)) out[String(row.key)] = { label: row.label, source: row.source === "user" ? "user" : "ai", confidence: row.confidence == null ? null : Number(row.confidence) };
      }
    }
    return out;
  }

  async saveStatementSentiments(
    rows: { key: string; evidenceId: string; label: string; source: "ai" | "user"; confidence: number | null; taskId: string | null }[],
    now: string,
  ) {
    if (!rows.length) return;
    await this.db.batch(rows.map((row) => this.db.prepare(STATEMENT_SENTIMENT_UPSERT_SQL).bind(row.key, row.evidenceId, row.label, row.source, row.confidence, row.taskId, now)));
  }

  async clearStatementSentiment(key: string) {
    await this.db.prepare("DELETE FROM ci_statement_sentiment WHERE statement_key = ?").bind(key).run();
  }

  async evidenceLabels(evidenceId: string): Promise<string[]> {
    const result = await this.db.prepare("SELECT label FROM ci_evidence_labels WHERE evidence_id = ?").bind(evidenceId).all<Row>();
    return result.results.map((row) => String(row.label));
  }

  async addEvidenceLabel(evidenceId: string, label: string, now: string) {
    await this.db.prepare("INSERT OR IGNORE INTO ci_evidence_labels (evidence_id, label, created_at) VALUES (?, ?, ?)").bind(evidenceId, label, now).run();
  }

  async setEvidenceLabels(evidenceId: string, labels: string[], now: string) {
    const statements = [this.db.prepare("DELETE FROM ci_evidence_labels WHERE evidence_id = ?").bind(evidenceId)];
    for (const label of labels) {
      statements.push(this.db.prepare("INSERT OR IGNORE INTO ci_evidence_labels (evidence_id, label, created_at) VALUES (?, ?, ?)").bind(evidenceId, label, now));
    }
    await this.db.batch(statements);
  }

  async updateCompanyDataSources(id: string, input: { dataSources: CiDataSource[]; productUrls: string[]; socialUrls: string[] }) {
    await this.db.prepare(`
      UPDATE ci_companies SET data_sources_json = ?, product_urls_json = ?, social_urls_json = ?
      WHERE id = ?
    `).bind(JSON.stringify(input.dataSources), JSON.stringify(input.productUrls), JSON.stringify(input.socialUrls), id).run();
  }

  /** A company's other names and domains. A direct write, like the data sources: it is the person's own statement of who the company is. */
  async updateCompanyIdentity(id: string, input: { aliases: string[]; ownedDomains: string[]; nameShared: boolean }, now: string) {
    await this.db.prepare("UPDATE ci_companies SET aliases_json = ?, owned_domains_json = ?, name_shared = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(input.aliases), JSON.stringify(input.ownedDomains), input.nameShared ? 1 : 0, now, id).run();
  }

  async updateCompanyScanState(id: string, scanState: CiCompany["scanState"]) {
    await this.db.prepare("UPDATE ci_companies SET scan_state = ? WHERE id = ?")
      .bind(scanState, id).run();
  }

  async updateCompanyLogo(input: {
    id: string;
    logoUrl: string | null;
    logoSource: CiCompany["logoSource"];
    logoUpdatedAt: string;
  }) {
    await this.db.prepare(`
      UPDATE ci_companies SET logo_url = ?, logo_source = ?, logo_updated_at = ?
      WHERE id = ?
    `).bind(input.logoUrl, input.logoSource, input.logoUpdatedAt, input.id).run();
  }

  async listCompanyPortfolio(options: {
    category: CiCompany["category"];
    includeArchived?: boolean;
  }): Promise<CiCompanyPortfolioSummary[]> {
    const companies = await this.listCompanies(options);
    if (!companies.length) return [];
    const ids = companies.map((company) => company.id);
    const placeholders = ids.map(() => "?").join(",");
    const [summaryRows, categoryRows] = await Promise.all([
      // Each count on its own: joining sources, evidence and scans together multiplied the rows read ~20 times.
      this.db.prepare(`
        SELECT c.id,
          (SELECT COUNT(*) FROM ci_sources s WHERE s.company_id = c.id) AS sourceCount,
          ev.evidenceCount, ev.latestEvidenceAt,
          (SELECT MAX(COALESCE(r.completed_at, r.started_at)) FROM ci_company_profile_scan_runs r
            WHERE r.company_id = c.id AND r.status IN ('completed','pending_review')) AS latestScanAt
        FROM ci_companies c
        LEFT JOIN (
          SELECT e.company_id, COUNT(*) AS evidenceCount, MAX(e.retrieved_at) AS latestEvidenceAt
          FROM ci_evidence e
          WHERE e.company_id IN (${placeholders}) AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
          GROUP BY e.company_id
        ) ev ON ev.company_id = c.id
        WHERE c.id IN (${placeholders})
      `).bind(...ids, ...ids).all<Row>(),
      this.db.prepare(`
        SELECT e.company_id AS companyId, t.slug, COUNT(DISTINCT e.id) AS count
        FROM ci_evidence e
        JOIN ci_evidence_classifications ec ON ec.evidence_id = e.id
        JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
        WHERE e.company_id IN (${placeholders}) AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        GROUP BY e.company_id, t.slug
      `).bind(...ids).all<Row>(),
    ]);
    return companies.map((company) => {
      const summary = summaryRows.results.find((row) => row.id === company.id);
      const evidenceCategoryCounts = Object.fromEntries(categoryRows.results
        .filter((row) => row.companyId === company.id)
        .map((row) => [String(row.slug), number(row.count)]));
      return {
        ...company,
        sourceCount: number(summary?.sourceCount),
        evidenceCount: number(summary?.evidenceCount),
        latestSuccessfulUpdateAt: latestSuccessfulUpdate(
          text(summary?.latestEvidenceAt),
          text(summary?.latestScanAt),
        ),
        evidenceCategoryCounts,
      };
    });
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
            id, company_id, source, scan_id, proposal_run_id, before_profile_json,
            after_profile_json, created_at
          ) VALUES (
            ?, (SELECT id FROM ci_companies WHERE id = ? AND updated_at = ?),
            ?, ?, NULL, ?, ?, ?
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

  /**
   * A scan whose request died mid-flight stays "collecting"/"analyzing" for ever, and the
   * one-active-scan-per-company index then rejects every new scan. Rows past the cutoff are
   * closed as failed, and a company still marked "scanning" is released so it can be retried.
   */
  async failStaleProfileScans(input: { now: string; companyId?: string; olderThanMinutes?: number }) {
    const cutoff = `-${input.olderThanMinutes ?? STALE_PROFILE_SCAN_MINUTES} minutes`;
    const scope = input.companyId ? "AND company_id = ?" : "";
    const values = input.companyId ? [input.companyId] : [];
    const stale = await this.db.prepare(`
      SELECT DISTINCT company_id AS companyId FROM ci_company_profile_scan_runs
      WHERE status IN ('collecting','analyzing') AND datetime(started_at) <= datetime(?, ?) ${scope}
    `).bind(input.now, cutoff, ...values).all<{ companyId: string }>();
    if (!stale.results.length) return 0;
    const result = await this.db.prepare(`
      UPDATE ci_company_profile_scan_runs SET
        status = 'failed',
        safe_error_code = 'PROFILE_SCAN_STALE',
        unresolved_reason = 'The scan stopped before it finished. Retry it to collect again.',
        completed_at = ?
      WHERE status IN ('collecting','analyzing') AND datetime(started_at) <= datetime(?, ?) ${scope}
    `).bind(input.now, input.now, cutoff, ...values).run();
    await this.db.batch(stale.results.map((row) => this.db.prepare(
      "UPDATE ci_companies SET scan_state = 'failed' WHERE id = ? AND scan_state = 'scanning'",
    ).bind(row.companyId)));
    return Number(result.meta.changes ?? 0);
  }

  async createCompanyProfileScanRun(scan: CiCompanyProfileScan) {
    await this.failStaleProfileScans({ now: new Date().toISOString(), companyId: scan.companyId });
    try {
      await this.db.prepare(`
        INSERT INTO ci_company_profile_scan_runs (
          id, company_id, trigger, status, company_updated_at, task_id,
          feedback_token, provider_id, model_id, policy_version,
          instruction_version, schema_version, scan_version, safe_error_code,
          unresolved_reason, review_outcome, started_at, completed_at
          , research_topics_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        JSON.stringify(scan.researchTopics ?? []),
      ).run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new CiValidationError(
          "A scan for this company is already running. Wait for it to finish, then refresh.",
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
    const [evidence, knowledgeCandidates, suggestions] = await Promise.all([
      this.db.prepare(`
        SELECT evidence_id AS evidenceId, canonical_url AS canonicalUrl,
          collection_status AS collectionStatus, error_code AS errorCode
        FROM ci_company_profile_scan_evidence
        WHERE scan_id = ? ORDER BY canonical_url
      `).bind(scan.id).all<Row>(),
      this.db.prepare(`
        SELECT id, scan_id AS scanId, company_id AS companyId, topic,
          statement, confidence, rationale,
          evidence_references_json AS evidenceReferencesJson, status,
          rejection_reason AS rejectionReason,
          reviewed_at AS reviewedAt, applied_at AS appliedAt,
          created_at AS createdAt
        FROM ci_company_knowledge_candidates
        WHERE scan_id = ? ORDER BY confidence DESC, created_at, id
      `).bind(scan.id).all<Row>(),
      this.db.prepare(`
        SELECT id, scan_id AS scanId, proposal_run_id AS proposalRunId,
          company_id AS companyId,
          field_name AS fieldName, operation,
          suggested_value_json AS suggestedValueJson, confidence, rationale,
          evidence_references_json AS evidenceReferencesJson, status,
          rejection_reason AS rejectionReason,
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
    scan.knowledgeCandidates = knowledgeCandidates.results.map(mapKnowledgeCandidate);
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
      ON CONFLICT(scan_id, canonical_url) DO UPDATE SET
        evidence_id = COALESCE(excluded.evidence_id, ci_company_profile_scan_evidence.evidence_id),
        collection_status = excluded.collection_status,
        error_code = excluded.error_code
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
        id, scan_id, proposal_run_id, company_id, field_name, operation, suggested_value_json,
        confidence, rationale, evidence_references_json, status, rejection_reason, reviewed_at,
        applied_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      suggestion.id,
      suggestion.scanId,
      suggestion.proposalRunId,
      suggestion.companyId,
      suggestion.fieldName,
      suggestion.operation,
      JSON.stringify(suggestion.suggestedValue),
      suggestion.confidence,
      suggestion.rationale,
      JSON.stringify(suggestion.evidenceReferences),
      suggestion.status,
      suggestion.rejectionReason,
      suggestion.reviewedAt,
      suggestion.appliedAt,
      suggestion.createdAt,
    )));
  }

  async insertCompanyKnowledgeCandidates(
    candidates: CiCompanyKnowledgeCandidate[],
  ) {
    if (!candidates.length) return;
    await this.db.batch(candidates.map((candidate) => this.db.prepare(`
      INSERT INTO ci_company_knowledge_candidates (
        id, scan_id, company_id, topic, statement, confidence, rationale,
        evidence_references_json, status, rejection_reason, reviewed_at, applied_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      candidate.id,
      candidate.scanId,
      candidate.companyId,
      candidate.topic,
      candidate.statement,
      candidate.confidence,
      candidate.rationale,
      JSON.stringify(candidate.evidenceReferences),
      candidate.status,
      candidate.rejectionReason,
      candidate.reviewedAt,
      candidate.appliedAt,
      candidate.createdAt,
    )));
  }

  /** A person's choice stands: AI only fills what nobody has set. */
  async setKnowledgeRelevance(id: string, relevance: string, source: "ai" | "user") {
    await this.db.prepare(`
      UPDATE ci_company_knowledge_items SET relevance = ?, relevance_source = ?
      WHERE id = ? ${source === "ai" ? "AND relevance_source IS NULL" : ""}
    `).bind(relevance, source, id).run();
  }

  async decideRegulation(slug: string, name: string, state: "tracked" | "ignored", decidedAt: string, kind: RegulationKind = "regulation") {
    await this.db.prepare(`
      INSERT INTO ci_regulations (slug, name, state, decided_at, kind) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET state = excluded.state, decided_at = excluded.decided_at, kind = excluded.kind
    `).bind(slug, name, state, decidedAt, kind).run();
  }

  /** Puts a name back to undecided, so it returns to the review list. */
  async clearRegulationDecision(slug: string) {
    await this.db.prepare("DELETE FROM ci_regulations WHERE slug = ?").bind(slug).run();
  }

  async listRegulations() {
    const result = await this.db.prepare("SELECT slug, name, state, kind FROM ci_regulations ORDER BY name").all<Row>();
    return result.results.map((row) => ({ slug: String(row.slug), name: String(row.name), state: String(row.state) as "tracked" | "ignored", kind: asKind(row.kind) }));
  }

  /** Regulator evidence the daily job has not analysed yet, oldest first. */
  async listUnanalysedRegulatorEvidence(limit: number) {
    const result = await this.db.prepare(`
      SELECT e.id FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id AND c.category = 'industry_governance' AND c.status = 'active'
      WHERE e.duplicate_of_id IS NULL AND e.normalized_content <> ''
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        AND NOT EXISTS (SELECT 1 FROM ci_analyses a WHERE a.evidence_id = e.id)
      ORDER BY e.retrieved_at LIMIT ?
    `).bind(limit).all<Row>();
    return result.results.map((row) => String(row.id));
  }

  /** Of these evidence ids, those not known to come from the public web: emails, uploads, pasted text. */
  async listPrivateEvidenceIds(ids: string[]) {
    const privateIds: string[] = [];
    const unique = [...new Set(ids)];
    for (let index = 0; index < unique.length; index += 50) {
      const batch = unique.slice(index, index + 50);
      const result = await this.db.prepare(`
        SELECT id FROM ci_evidence
        WHERE id IN (${batch.map(() => "?").join(", ")})
          AND COALESCE(json_extract(metadata_json, '$.acquisition'), '') NOT IN (${PUBLIC_ACQUISITIONS.map(() => "?").join(", ")})
      `).bind(...batch, ...PUBLIC_ACQUISITIONS).all<Row>();
      privateIds.push(...result.results.map((row) => String(row.id)));
    }
    return privateIds;
  }

  /** Soft removal of an accepted knowledge item: kept for audit, skipped by every reader. */
  async removeKnowledgeItem(id: string, companyId: string | null, removedAt = new Date().toISOString()) {
    const result = await this.db.prepare(`
      UPDATE ci_company_knowledge_items SET removed_at = ?
      WHERE id = ? AND removed_at IS NULL ${companyId ? "AND company_id = ?" : ""}
    `).bind(...[removedAt, id, ...(companyId ? [companyId] : [])]).run();
    return Number(result.meta.changes ?? 0) > 0;
  }

  async listProductOverrides(companyId: string) {
    return listProductOverrides(this.db, companyId);
  }

  async listCompanyKnowledgeItems(companyId: string) {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, topic, statement, confidence,
        origin_scan_id AS originScanId,
        origin_candidate_id AS originCandidateId,
        created_at AS createdAt, updated_at AS updatedAt,
        relevance, relevance_source AS relevanceSource
      FROM ci_company_knowledge_items
      WHERE company_id = ? AND removed_at IS NULL ORDER BY created_at DESC, id
    `).bind(companyId).all<Row>();
    return Promise.all(result.results.map(async (row): Promise<CiCompanyKnowledgeItem> => {
      const sources = await this.db.prepare(`
        SELECT id, knowledge_item_id AS knowledgeItemId,
          evidence_id AS evidenceId, source_url AS sourceUrl,
          excerpt, claim, created_at AS createdAt
        FROM ci_company_knowledge_item_sources
        WHERE knowledge_item_id = ? ORDER BY created_at, id
      `).bind(String(row.id)).all<Row>();
      return {
        id: String(row.id),
        companyId: String(row.companyId),
        topic: String(row.topic) as CiCompanyKnowledgeItem["topic"],
        statement: String(row.statement),
        confidence: number(row.confidence),
        originScanId: String(row.originScanId),
        originCandidateId: String(row.originCandidateId),
        createdAt: String(row.createdAt),
        updatedAt: String(row.updatedAt),
        relevance: text(row.relevance),
        relevanceSource: text(row.relevanceSource),
        sources: sources.results.map((source) => ({
          id: String(source.id),
          knowledgeItemId: String(source.knowledgeItemId),
          evidenceId: String(source.evidenceId),
          sourceUrl: String(source.sourceUrl),
          excerpt: String(source.excerpt),
          claim: String(source.claim),
          createdAt: String(source.createdAt),
        })),
      };
    }));
  }

  async listCompanyProfileRevisions(companyId: string) {
    const result = await this.db.prepare(`
      SELECT id, company_id AS companyId, source, scan_id AS scanId,
        proposal_run_id AS proposalRunId,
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
      proposalRunId: text(row.proposalRunId),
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
    validatedFields?: string[];
    decisions: Array<{
      suggestionId: string;
      status: "applied" | "edited" | "rejected";
      suggestedValue: string | string[];
      applied: boolean;
      rejectionReason?: string | null;
    }>;
    knowledgeDecisions?: Array<{
      candidate: CiCompanyKnowledgeCandidate;
      candidateId: string;
      statement: string;
      status: "applied" | "edited" | "rejected";
      applied: boolean;
      rejectionReason?: string | null;
      itemId: string | null;
      sourceIds: string[];
    }>;
  }) {
    const statements: D1PreparedStatement[] = [];
    if (input.decisions.length) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_company_profile_revisions (
          id, company_id, source, scan_id, proposal_run_id, before_profile_json,
          after_profile_json, created_at
        ) VALUES (
          ?, (SELECT id FROM ci_companies WHERE id = ? AND updated_at = ?),
          'scan', ?, NULL, ?, ?, ?
        )
      `).bind(
        input.revisionId,
        input.companyId,
        input.expectedUpdatedAt,
        input.scanId,
        profileJson(input.before),
        profileJson(input.after),
        input.updatedAt,
      ));
      statements.push(this.db.prepare(`
        UPDATE ci_companies SET name = ?, slug = ?, legal_entities_json = ?,
          website_url = ?, product_urls_json = ?, social_urls_json = ?,
          notes = ?, validated_fields_json = ?, updated_at = ?
        WHERE id = ? AND updated_at = ?
      `).bind(
        input.after.name,
        input.slug,
        JSON.stringify(input.after.legalEntities),
        input.after.websiteUrl,
        JSON.stringify(input.after.productUrls),
        JSON.stringify(input.after.socialUrls),
        input.after.notes,
        JSON.stringify(input.validatedFields ?? []),
        input.updatedAt,
        input.companyId,
        input.expectedUpdatedAt,
      ));
    }
    for (const decision of input.decisions) {
      statements.push(this.db.prepare(`
        UPDATE ci_company_field_suggestions
        SET status = ?, suggested_value_json = ?, rejection_reason = ?, reviewed_at = ?,
          applied_at = ?
        WHERE id = ? AND scan_id = ? AND company_id = ? AND status = 'pending'
      `).bind(
        decision.status,
        JSON.stringify(decision.suggestedValue),
        decision.rejectionReason ?? null,
        input.updatedAt,
        decision.applied ? input.updatedAt : null,
        decision.suggestionId,
        input.scanId,
        input.companyId,
      ));
    }
    for (const decision of input.knowledgeDecisions ?? []) {
      statements.push(this.db.prepare(`
        UPDATE ci_company_knowledge_candidates
        SET status = ?, statement = ?, rejection_reason = ?, reviewed_at = ?, applied_at = ?
        WHERE id = ? AND scan_id = ? AND company_id = ? AND status = 'pending'
      `).bind(
        decision.status,
        decision.statement,
        decision.rejectionReason ?? null,
        input.updatedAt,
        decision.applied ? input.updatedAt : null,
        decision.candidateId,
        input.scanId,
        input.companyId,
      ));
      if (!decision.applied || !decision.itemId) continue;
      statements.push(this.db.prepare(`
        INSERT INTO ci_company_knowledge_items (
          id, company_id, topic, statement, confidence, origin_scan_id,
          origin_candidate_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        decision.itemId,
        input.companyId,
        decision.candidate.topic,
        decision.statement,
        decision.candidate.confidence,
        input.scanId,
        decision.candidateId,
        input.updatedAt,
        input.updatedAt,
      ));
      decision.candidate.evidenceReferences.forEach((reference, index) => {
        statements.push(this.db.prepare(`
          INSERT INTO ci_company_knowledge_item_sources (
            id, knowledge_item_id, evidence_id, source_url, excerpt, claim,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(
          decision.sourceIds[index],
          decision.itemId,
          reference.evidenceId,
          reference.sourceUrl,
          reference.excerpt,
          reference.claim,
          input.updatedAt,
        ));
      });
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
    statements.push(this.db.prepare(`
      UPDATE ci_operations SET state = 'succeeded', stage = 'review_completed',
        message = 'Profile and knowledge suggestions were reviewed and applied atomically.',
        completed_units = COALESCE(total_units, completed_units),
        completed_at = ?, heartbeat_at = ?,
        result_route = ?
      WHERE scan_id = ? AND state = 'awaiting_review'
    `).bind(
      input.updatedAt,
      input.updatedAt,
      `/competitive-intelligence/companies/${input.companyId}#profile-review`,
      input.scanId,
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
          "The company changed again while this review was open. Refresh the latest profile and review every suggestion again.",
          "COMPANY_SCAN_REVIEW_CONFLICT",
          409,
        );
      }
      throw error;
    }
  }

  async listSources(
    companyId?: string,
    options: { includeArchived?: boolean } = {},
  ) {
    const query = `
      SELECT s.id, s.company_id AS companyId, c.name AS companyName,
        s.source_type AS sourceType, s.label, s.url,
        s.canonical_url AS canonicalUrl, s.enabled,
        s.is_official_source AS isOfficialSource,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.enabled_before_archive AS enabledBeforeArchive,
        s.status_before_archive AS statusBeforeArchive,
        s.reliability_grade AS reliabilityGrade, s.grade_override AS gradeOverride,
        s.register_note AS registerNote, s.monitoring_state AS monitoringState,
        c.status AS companyStatus,
        s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
      ${companyId
        ? "WHERE s.company_id = ?"
        : options.includeArchived
          ? ""
          : "WHERE c.status = 'active'"}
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
        s.is_official_source AS isOfficialSource,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.enabled_before_archive AS enabledBeforeArchive,
        s.status_before_archive AS statusBeforeArchive,
        s.reliability_grade AS reliabilityGrade, s.grade_override AS gradeOverride,
        s.register_note AS registerNote, s.monitoring_state AS monitoringState,
        c.status AS companyStatus,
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
          is_official_source, cadence_hours, etag, last_modified,
          last_checked_at, next_due_at, latest_status,
          reliability_grade, grade_override, register_note, monitoring_state,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        source.id,
        source.companyId,
        source.sourceType,
        source.label,
        source.url,
        source.canonicalUrl,
        source.enabled ? 1 : 0,
        source.isOfficialSource ? 1 : 0,
        source.cadenceHours,
        source.etag,
        source.lastModified,
        source.lastCheckedAt,
        source.nextDueAt,
        source.latestStatus,
        source.reliabilityGrade ?? null,
        source.gradeOverride ?? null,
        source.registerNote ?? null,
        source.monitoringState ?? "monitor",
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

  async setSourceEnabledByUrl(companyId: string, canonicalUrl: string, enabled: boolean, now: string) {
    await this.db.prepare("UPDATE ci_sources SET enabled = ?, updated_at = ? WHERE company_id = ? AND canonical_url = ?")
      .bind(enabled ? 1 : 0, now, companyId, canonicalUrl).run();
  }

  async listDueSources(now: string, limit: number, options: { competitorsOnly?: boolean } = {}) {
    const result = await this.db.prepare(`
      SELECT s.id, s.company_id AS companyId, c.name AS companyName,
        s.source_type AS sourceType, s.label, s.url,
        s.canonical_url AS canonicalUrl, s.enabled,
        s.is_official_source AS isOfficialSource,
        s.cadence_hours AS cadenceHours, s.etag,
        s.last_modified AS lastModified, s.last_checked_at AS lastCheckedAt,
        s.next_due_at AS nextDueAt, s.latest_status AS latestStatus,
        s.enabled_before_archive AS enabledBeforeArchive,
        s.status_before_archive AS statusBeforeArchive,
        s.reliability_grade AS reliabilityGrade, s.grade_override AS gradeOverride,
        s.register_note AS registerNote, s.monitoring_state AS monitoringState,
        c.status AS companyStatus,
        s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
      WHERE s.enabled = 1 AND c.status = 'active' AND NOT (s.monitoring_state = 'blocked' AND COALESCE(s.register_note, '') LIKE 'Identity mismatch:%')
        ${options.competitorsOnly ? "AND c.category = 'competitor' AND s.monitoring_state = 'monitor'" : ""}
        AND (s.next_due_at IS NULL OR s.next_due_at <= ?)
      ORDER BY COALESCE(s.next_due_at, s.created_at) LIMIT ?
    `).bind(now, limit).all<Row>();
    return result.results.map(mapSource);
  }

  async claimSourceScan(sourceId: string, now: string) {
    const result = await this.db.prepare(`
      UPDATE ci_sources SET latest_status = 'scanning', updated_at = ?
      WHERE id = ? AND enabled = 1 AND latest_status != 'scanning'
        AND EXISTS (
          SELECT 1 FROM ci_companies c
          WHERE c.id = ci_sources.company_id AND c.status = 'active'
        )
    `).bind(now, sourceId).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  /** The newest stored captures of a source, newest first. */
  async recentEvidenceForSource(sourceId: string, limit: number) {
    const { results } = await this.db.prepare(`
      SELECT id, version_number AS versionNumber, retrieved_at AS retrievedAt, canonical_url AS canonicalUrl
      FROM ci_evidence WHERE source_id = ?
      ORDER BY version_number DESC LIMIT ?
    `).bind(sourceId, limit).all<Row>();
    return results.map((row) => ({
      id: String(row.id),
      versionNumber: number(row.versionNumber),
      retrievedAt: String(row.retrievedAt),
      canonicalUrl: text(row.canonicalUrl),
    }));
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

  async findEvidenceByHash(
    companyId: string,
    normalizedHash: string,
    excludeSourceId?: string,
  ) {
    const row = await this.db.prepare(`
      SELECT id FROM ci_evidence
      WHERE company_id = ? AND normalized_hash = ? ${excludeSourceId ? "AND (source_id IS NULL OR source_id != ?)" : ""}
      ORDER BY retrieved_at LIMIT 1
    `).bind(
      ...(excludeSourceId
        ? [companyId, normalizedHash, excludeSourceId]
        : [companyId, normalizedHash]),
    ).first<Row>();
    return row ? String(row.id) : null;
  }

  async insertEvidence(input: EvidenceInsert): Promise<void>;
  async insertEvidence(input: EvidenceInsert, skipExisting: true): Promise<boolean>;
  async insertEvidence(input: EvidenceInsert, skipExisting = false): Promise<void | boolean> {
    const result = await this.db.prepare(`
      INSERT INTO ci_evidence (
        id, company_id, source_id, version_number, previous_evidence_id,
        duplicate_of_id, original_url, canonical_url, title, author, language,
        media_type, published_at, retrieved_at, original_content,
        normalized_content, original_hash, normalized_hash, metadata_json, created_at,
        is_official_source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ${skipExisting ? "ON CONFLICT(id) DO NOTHING" : ""}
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
      input.isOfficialSource ? 1 : 0,
    ).run();
    if (skipExisting) return Number(result.meta.changes) > 0;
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
      // Topic corrections never touch the buying-stage classification (stage has its own control).
      this.db.prepare(
        "DELETE FROM ci_evidence_classifications WHERE evidence_id = ? AND term_id IN (SELECT id FROM ci_taxonomy_terms WHERE dimension = 'topic')",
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

  /** Evidence per competitor for the gap check: current versions only, within the window. */
  async listGapEvidence(since: string) {
    const result = await this.db.prepare(`
      SELECT e.company_id AS companyId, s.source_type AS sourceType, s.url AS sourceUrl, e.published_at AS publishedAt,
        (SELECT GROUP_CONCAT(t.label, '||') FROM ci_evidence_classifications ec
          JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
          WHERE ec.evidence_id = e.id) AS categories
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id AND c.status = 'active' AND c.category = 'competitor'
      LEFT JOIN ci_sources s ON s.id = e.source_id
      WHERE e.duplicate_of_id IS NULL AND COALESCE(e.published_at, e.retrieved_at) >= ?
        AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
      LIMIT 5000
    `).bind(since).all<Row>();
    return result.results.map((row) => ({
      companyId: String(row.companyId),
      sourceClass: row.sourceType ? sourceClassOf({ sourceType: String(row.sourceType), url: String(row.sourceUrl) }) : null,
      categories: categories(row.categories),
      publishedAt: text(row.publishedAt),
    }));
  }

  /** What extraction proposed but wasn't sure enough to file, least sure first. */
  async listUnsureItems(limit = 12): Promise<UnsureItem[]> {
    const result = await this.db.prepare(`
      SELECT 'signal' AS kind, s.id, s.company_id AS companyId, c.name AS companyName, s.statement AS text, s.confidence
      FROM ci_signals s JOIN ci_companies c ON c.id = s.company_id AND c.status = 'active'
      WHERE s.state = 'proposed' AND s.confidence < ?1
      UNION ALL
      SELECT 'event' AS kind, e.id, e.company_id AS companyId, c.name AS companyName, e.description AS text, COALESCE(e.confidence, 0) AS confidence
      FROM ci_events e JOIN ci_companies c ON c.id = e.company_id AND c.status = 'active'
      WHERE e.state = 'proposed' AND COALESCE(e.confidence, 0) < ?1
      ORDER BY confidence LIMIT ?2
    `).bind(AUTO_FILE_MIN_CONFIDENCE, limit).all<Row>();
    return result.results.map((row) => ({
      kind: row.kind === "event" ? "event" : "signal",
      id: String(row.id),
      companyId: String(row.companyId),
      companyName: String(row.companyName),
      text: String(row.text),
      confidence: Number(row.confidence),
    }));
  }

  async listAnsweredQuestionKeys() {
    const result = await this.db.prepare("SELECT entity_id AS key FROM ci_annotations WHERE entity_type = ?").bind(ANSWER_ENTITY_TYPE).all<Row>();
    return new Set(result.results.map((row) => String(row.key)));
  }

  /** Why the latest AI analysis of this evidence did not finish, or null when it never failed. */
  async getLatestUnresolvedReason(evidenceId: string): Promise<string | null> {
    const row = await this.db.prepare(`
      SELECT unresolved_reason AS reason FROM ci_analyses
      WHERE evidence_id = ? AND status = 'unresolved' AND unresolved_reason IS NOT NULL
      ORDER BY generated_at DESC LIMIT 1
    `).bind(evidenceId).first<Row>();
    return text(row?.reason);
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
    evidenceId?: string;
    query?: string;
    category?: string;
    limit?: number;
    includeArchived?: boolean;
    /** Archived (dismissed) evidence only; it is otherwise excluded everywhere. */
    archivedOnly?: boolean;
  } & PageOptions = {}) {
    return (await this.listEvidencePage(options)).items;
  }

  async listEvidencePage(options: {
    companyId?: string;
    evidenceId?: string;
    query?: string;
    category?: string;
    includeArchived?: boolean;
    archivedOnly?: boolean;
  } & PageOptions = {}): Promise<ResultPage<CiEvidenceSummary>> {
    const where: string[] = [options.archivedOnly ? "EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)" : "NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)"];
    const values: unknown[] = [];
    restrictCompanies(where, values, "e.company_id", options.companyIds);
    if (options.evidenceId) { where.push("e.id = ?"); values.push(options.evidenceId); }
    if (options.companyId) {
      where.push("e.company_id = ?");
      values.push(options.companyId);
    } else if (!options.includeArchived) {
      where.push("c.status = 'active'");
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
    const page = await this.readPage(evidenceSelect, where, values, "e.retrieved_at DESC, e.id", options, 50, 100);
    return { ...page, items: page.items.map(mapEvidence) };
  }

  async getEvidence(id: string): Promise<CiEvidenceDetail | null> {
    const row = await this.db.prepare(`
      SELECT e.id, e.company_id AS companyId, c.name AS companyName,
      e.source_id AS sourceId, e.version_number AS versionNumber, e.title,
      e.original_url AS originalUrl, e.canonical_url AS canonicalUrl,
      e.media_type AS mediaType, e.published_at AS publishedAt,
      e.retrieved_at AS retrievedAt, e.normalized_hash AS normalizedHash,
      e.duplicate_of_id AS duplicateOfId, (SELECT ar.archived_at FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id) AS archivedAt,
      e.previous_evidence_id AS previousEvidenceId, c.status AS companyStatus,
      ws.reviewed_at AS reviewedAt, ws.profile_linked_at AS profileLinkedAt,
      (SELECT pr.status FROM ci_processing_runs pr WHERE pr.evidence_id = e.id
        ORDER BY pr.started_at DESC LIMIT 1) AS processingStatus,
      (SELECT GROUP_CONCAT(t.label, '||')
        FROM ci_evidence_classifications ec
        JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
        WHERE ec.evidence_id = e.id) AS categories,
      e.author, e.language, e.original_content AS originalContent,
      e.normalized_content AS normalizedContent, e.original_hash AS originalHash,
      e.is_official_source AS isOfficialSource, c.category AS companyCategory,
      e.metadata_json AS metadataJson, s.label AS sourceLabel
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id
      LEFT JOIN ci_evidence_workflow_state ws ON ws.evidence_id = e.id
      LEFT JOIN ci_sources s ON s.id = e.source_id
      WHERE e.id = ? LIMIT 1
    `).bind(id).first<Row>();
    if (!row) return null;
    const [checks, stages, aliases, archive] = await Promise.all([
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
      this.db.prepare(`
        SELECT requested_url AS requestedUrl, final_url AS finalUrl,
          scan_id AS scanId
        FROM ci_evidence_aliases WHERE evidence_id = ? ORDER BY created_at, requested_url
      `).bind(id).all<Row>(),
      this.db.prepare(`
        SELECT original_target_url AS originalTargetUrl,
          snapshot_url AS snapshotUrl, archive_host AS archiveHost,
          snapshot_at AS snapshotAt, retrieved_at AS retrievedAt,
          initiated_by AS initiatedBy
        FROM ci_archive_retrievals WHERE evidence_id = ?
        ORDER BY retrieved_at DESC LIMIT 1
      `).bind(id).first<Row>(),
    ]);
    return {
      ...mapEvidence(row),
      companyCategory: (text(row.companyCategory) ?? "competitor") as CiCompany["category"],
      author: text(row.author),
      language: text(row.language),
      originalContent: String(row.originalContent),
      normalizedContent: String(row.normalizedContent),
      originalHash: String(row.originalHash),
      metadata: json(row.metadataJson, {}),
      sourceLabel: text(row.sourceLabel),
      aliases: aliases.results.map((alias) => ({
        requestedUrl: String(alias.requestedUrl),
        finalUrl: String(alias.finalUrl),
        scanId: text(alias.scanId),
      })),
      archiveProvenance: archive
        ? {
            originalTargetUrl: String(archive.originalTargetUrl),
            snapshotUrl: String(archive.snapshotUrl),
            archiveHost: String(archive.archiveHost),
            snapshotAt: text(archive.snapshotAt),
            retrievedAt: String(archive.retrievedAt),
            initiatedBy: String(archive.initiatedBy),
          }
        : null,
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
    evidence: Array<{ evidenceId: string; excerpt: string; excerptEn?: string | null; claim: string }>;
    effectiveDate?: string | null;
    jurisdiction?: string | null;
    applicability?: string | null;
    complianceType?: string | null;
    detectedLanguage?: string | null;
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_insights (
          id, company_id, analysis_id, title, summary, facts_json,
          observations_json, assumptions_json, implications_json, risks_json,
          opportunities_json, recommended_actions_json, strategic_importance,
          relevance, confidence, novelty, recency, evidence_quality,
          feedback_score, final_score, ranking_policy_version, categories_json,
          rationale, status, version, generated_at, effective_date, jurisdiction,
          applicability, compliance_type, detected_language
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?)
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
        input.effectiveDate ?? null,
        input.jurisdiction ?? null,
        input.applicability ?? null,
        input.complianceType ?? null,
        input.detectedLanguage ?? null,
      ),
    ];
    for (const evidence of input.evidence) {
      statements.push(this.db.prepare(`
        INSERT INTO ci_insight_evidence (insight_id, evidence_id, excerpt, claim)
        VALUES (?, ?, ?, ?)
      `).bind(input.id, evidence.evidenceId, evidence.excerpt, evidence.claim));
    }
    await this.db.batch(statements);
    await this.saveExcerptTranslations(input);
  }

  /** English translations of non-English excerpts (migration 0060), linked to their insight and evidence. Best effort. */
  private async saveExcerptTranslations(input: { id: string; generatedAt: string; detectedLanguage?: string | null; evidence: Array<{ evidenceId: string; excerptEn?: string | null }> }) {
    try {
      const language = normalizeLanguage(input.detectedLanguage);
      if (!language || language.tag === "en" || !geoLayerEnabled()) return;
      const geo = new D1GeoRepository(this.db);
      for (const ref of input.evidence) {
        if (!ref.excerptEn) continue;
        await geo.saveTranslation({
          subjectType: "insight", subjectId: `${input.id}|${ref.evidenceId}`, kind: "excerpt",
          sourceLanguage: language.tag, textEn: ref.excerptEn, modelVersion: CI_ANALYSIS_SCHEMA_VERSION,
        }, input.generatedAt);
      }
    } catch {
      // Observation only.
    }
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
    includeArchived?: boolean;
  } & PageOptions = {}) {
    return (await this.listInsightsPage(options)).items;
  }

  async listInsightsPage(options: {
    companyId?: string;
    query?: string;
    status?: string;
    includeArchived?: boolean;
  } & PageOptions = {}): Promise<ResultPage<CiInsight>> {
    const where: string[] = [];
    const values: unknown[] = [];
    restrictCompanies(where, values, "i.company_id", options.companyIds);
    if (options.companyId) {
      where.push("i.company_id = ?");
      values.push(options.companyId);
    } else if (!options.includeArchived) {
      where.push("c.status = 'active'");
    }
    if (options.query) {
      where.push("(i.title LIKE ? OR i.summary LIKE ?)");
      const pattern = `%${options.query.replace(/[%_]/g, "")}%`;
      values.push(pattern, pattern);
    }
    where.push("i.status = ?");
    values.push(options.status ?? "active");
    where.push("i.archived_at IS NULL");
    const page = await this.readPage(insightSelect, where, values, "i.final_score DESC, i.generated_at DESC, i.id", options, 50, 100);
    return { ...page, items: page.items.map(mapInsight) };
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
      WHERE ie.insight_id = ? AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id) ORDER BY e.retrieved_at DESC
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
    /** Structured decision event (feedback.ts); legacy callers leave these unset. */
    decision?: string | null;
    reason?: string | null;
    policyVersions?: Record<string, string>;
    pattern?: Record<string, unknown>;
  }) {
    await this.prepareFeedback(input).run();
  }

  prepareFeedback(input: Parameters<D1CompetitiveIntelligenceRepository["addFeedback"]>[0], afterChanges?: number) {
    const statement = this.db.prepare(`
      INSERT INTO ci_feedback (
        id, entity_type, entity_id, task_id, outcome, helpful, comment,
        decision, reason, policy_versions_json, pattern_json, created_at
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      ${afterChanges === undefined ? "" : "WHERE changes() = ?"}
    `);
    const values = [
      input.id,
      input.entityType,
      input.entityId,
      input.taskId,
      input.outcome,
      input.helpful == null ? null : input.helpful ? 1 : 0,
      input.comment,
      input.decision ?? null,
      input.reason ?? null,
      JSON.stringify(input.policyVersions ?? {}),
      JSON.stringify(input.pattern ?? {}),
      input.createdAt,
    ];
    // In a decision batch, record feedback only when the preceding guarded update succeeded.
    if (afterChanges !== undefined) values.push(afterChanges);
    return statement.bind(...values);
  }

  async listFeedback(entityType: string, entityId: string) {
    const result = await this.db.prepare(`
      SELECT id, entity_type AS entityType, entity_id AS entityId, task_id AS taskId,
        outcome, helpful, comment, decision, reason,
        policy_versions_json AS policyVersionsJson, pattern_json AS patternJson,
        created_at AS createdAt
      FROM ci_feedback WHERE entity_type = ? AND entity_id = ?
      ORDER BY created_at DESC, id
    `).bind(entityType, entityId).all<Row>();
    return result.results.map((row) => ({
      id: String(row.id),
      entityType: String(row.entityType),
      entityId: String(row.entityId),
      taskId: text(row.taskId),
      outcome: String(row.outcome),
      helpful: row.helpful == null ? null : Boolean(row.helpful),
      comment: text(row.comment),
      decision: text(row.decision),
      reason: text(row.reason),
      policyVersions: json<Record<string, string>>(row.policyVersionsJson, {}),
      pattern: json<Record<string, unknown>>(row.patternJson, {}),
      createdAt: String(row.createdAt),
    }));
  }

  /** Source register columns (framework D1): grade override, note, monitoring state. */
  async updateSourceRegister(
    id: string,
    input: {
      gradeOverride?: string | null;
      registerNote?: string | null;
      monitoringState?: CiSource["monitoringState"];
      reliabilityGrade?: string | null;
      cadenceHours?: number;
    },
    updatedAt: string,
  ) {
    const sets: string[] = [];
    const params: unknown[] = [];
    if ("gradeOverride" in input) { sets.push("grade_override = ?"); params.push(input.gradeOverride ?? null); }
    if ("registerNote" in input) { sets.push("register_note = ?"); params.push(input.registerNote ?? null); }
    if ("monitoringState" in input && input.monitoringState) { sets.push("monitoring_state = ?"); params.push(input.monitoringState); }
    if ("reliabilityGrade" in input) { sets.push("reliability_grade = ?"); params.push(input.reliabilityGrade ?? null); }
    if (typeof input.cadenceHours === "number") { sets.push("cadence_hours = ?"); params.push(input.cadenceHours); }
    if (!sets.length) return this.getSource(id);
    sets.push("updated_at = ?");
    params.push(updatedAt, id);
    await this.db.prepare(`UPDATE ci_sources SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
    return this.getSource(id);
  }

  /** D7: mark evidence processed and link it to what it produced. Idempotent. */
  async markEvidenceProcessed(evidenceIds: string[], product: CiEvidenceProduct, now: string) {
    const statements = markProcessedStatements(evidenceIds, product, now);
    if (!statements.length) return;
    await this.db.batch(statements.map((statement) => this.db.prepare(statement.sql).bind(...statement.params)));
  }

  async listEvidenceProducts(evidenceId: string): Promise<CiEvidenceProductLink[]> {
    const result = await this.db.prepare(`
      SELECT evidence_id AS evidenceId, product_type AS type, product_id AS id, created_at AS createdAt
      FROM ci_evidence_products WHERE evidence_id = ? ORDER BY created_at, product_type, product_id
    `).bind(evidenceId).all<Row>();
    return result.results.map((row) => ({
      evidenceId: String(row.evidenceId),
      type: String(row.type) as CiEvidenceProductLink["type"],
      id: String(row.id),
      createdAt: String(row.createdAt),
    }));
  }

  async getEvidenceProcessedAt(evidenceId: string) {
    const row = await this.db.prepare(
      "SELECT processed_at AS processedAt FROM ci_evidence_workflow_state WHERE evidence_id = ?",
    ).bind(evidenceId).first<Row>();
    return row ? text(row.processedAt) : null;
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
    readiness?: import("./types").CiBriefReadiness;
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
        supersedes_id, generated_at, readiness_json
      ) VALUES (?, ?, ?, ?, ?, 'active', '1.0.0', '1.0.0', '1.0.0', ?, ?, ?)
    `).bind(
      input.id,
      input.companyId,
      input.title,
      input.contentMarkdown,
      input.version,
      input.supersedesId,
      input.generatedAt,
      input.readiness ? JSON.stringify(input.readiness) : null,
    ));
    for (const evidenceId of [...new Set(input.evidenceIds)]) {
      statements.push(this.db.prepare(
        "INSERT INTO ci_brief_evidence (brief_id, evidence_id) VALUES (?, ?)",
      ).bind(input.id, evidenceId));
    }
    await this.db.batch(statements);
  }

  async listBriefs(
    companyId?: string,
    options: { includeArchived?: boolean } = {},
  ) {
    const statement = this.db.prepare(`
      SELECT b.id, b.company_id AS companyId, c.name AS companyName, b.title,
        b.content_markdown AS contentMarkdown, b.version, b.status,
        b.generated_at AS generatedAt, b.readiness_json AS readinessJson,
        (SELECT COUNT(*) FROM ci_brief_evidence be WHERE be.brief_id = b.id) AS evidenceCount
      FROM ci_briefs b JOIN ci_companies c ON c.id = b.company_id
      WHERE b.archived_at IS NULL
      ${companyId
        ? "AND b.company_id = ?"
        : options.includeArchived
          ? ""
          : "AND c.status = 'active'"}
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
      readiness: json(row.readinessJson, null),
    }));
  }

  async getBrief(id: string) {
    const row = await this.db.prepare(`
      SELECT b.id, b.company_id AS companyId, c.name AS companyName, b.title,
        b.content_markdown AS contentMarkdown, b.version, b.status,
        b.generated_at AS generatedAt, b.readiness_json AS readinessJson,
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
      readiness: json<import("./types").CiBriefReadiness | null>(row.readinessJson, null),
    } satisfies CiBrief : null;
  }

  /**
   * Briefs and dossiers a new or corrected piece of evidence may change: the company's live ones,
   * flagged when they already cite one of `evidenceIds`. Read-only; nothing is recomposed here.
   */
  async listImpactedOutputs(companyId: string, evidenceIds: string[]): Promise<Array<{ kind: "brief" | "dossier"; id: string; title: string; version: number; date: string; cites: boolean }>> {
    const ids = JSON.stringify([...new Set(evidenceIds)]);
    const [briefs, dossiers] = await Promise.all([
      this.db.prepare(`
        SELECT b.id, b.title, b.version, b.generated_at AS date,
          EXISTS (SELECT 1 FROM ci_brief_evidence be WHERE be.brief_id = b.id AND be.evidence_id IN (SELECT value FROM json_each(?))) AS cites
        FROM ci_briefs b WHERE b.company_id = ? AND b.archived_at IS NULL AND b.status = 'active'
        ORDER BY b.version DESC LIMIT 5
      `).bind(ids, companyId).all<Row>(),
      this.db.prepare(`
        SELECT d.id, d.title, d.version, d.composed_at AS date,
          EXISTS (SELECT 1 FROM ci_dossier_evidence de WHERE de.dossier_id = d.id AND de.evidence_id IN (SELECT value FROM json_each(?))) AS cites
        FROM ci_dossiers d WHERE d.company_id = ? AND d.status = 'active'
        ORDER BY d.version DESC LIMIT 3
      `).bind(ids, companyId).all<Row>(),
    ]);
    const map = (kind: "brief" | "dossier") => (row: Row) => ({ kind, id: String(row.id), title: String(row.title), version: number(row.version), date: String(row.date), cites: number(row.cites) > 0 });
    return [...briefs.results.map(map("brief")), ...dossiers.results.map(map("dossier"))];
  }

  /** Stored release-notes entries (importKind release_notes_file): hashes for dedup, latest version per entry id. */
  async listReleaseNoteEntries(companyId: string | null): Promise<Array<{ hash: string | null; entryId: string | null; id: string; versionNumber: number }>> {
    const result = await this.db.prepare(`
      SELECT json_extract(metadata_json, '$.contentHash') AS hash, json_extract(metadata_json, '$.entryId') AS entryId, id, version_number AS versionNumber
      FROM ci_evidence WHERE json_extract(metadata_json, '$.importKind') = 'release_notes_file' ${companyId ? "AND company_id = ?" : ""}
      ORDER BY version_number
    `).bind(...(companyId ? [companyId] : [])).all<Row>();
    return result.results.map((row) => ({ hash: text(row.hash), entryId: text(row.entryId), id: String(row.id), versionNumber: number(row.versionNumber) }));
  }

  async createOperation(input: Omit<CiOperation, "companyName">) {
    await this.db.prepare(`
      INSERT OR IGNORE INTO ci_operations (
        id, operation_type, parent_operation_id, correlation_key, retry_of_id,
        company_id, source_id, evidence_id, scan_id, analysis_id, proposal_id,
        brief_id, state, stage, completed_units, total_units, message,
        safe_error_code, retryable, attempt_count, initiator, created_at,
        started_at, heartbeat_at, completed_at, result_route,
        resolved_by_operation_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      input.id,
      input.operationType,
      input.parentOperationId,
      input.correlationKey,
      input.retryOfId,
      input.companyId,
      input.sourceId,
      input.evidenceId,
      input.scanId,
      input.analysisId,
      input.proposalId,
      input.briefId,
      input.state,
      input.stage,
      input.completedUnits,
      input.totalUnits,
      input.message,
      input.safeErrorCode,
      input.retryable ? 1 : 0,
      input.attemptCount,
      input.initiator,
      input.createdAt,
      input.startedAt,
      input.heartbeatAt,
      input.completedAt,
      input.resultRoute,
      input.resolvedByOperationId,
    ).run();
    const row = input.correlationKey
      ? await this.db.prepare(`
          ${operationSelect} WHERE o.correlation_key = ? LIMIT 1
        `).bind(input.correlationKey).first<Row>()
      : await this.db.prepare(`
          ${operationSelect} WHERE o.id = ? LIMIT 1
        `).bind(input.id).first<Row>();
    if (!row) throw new Error("Operation could not be created");
    return mapOperation(row);
  }

  async updateOperation(
    operationId: string,
    update: Partial<Pick<
      CiOperation,
      | "state"
      | "stage"
      | "completedUnits"
      | "totalUnits"
      | "message"
      | "safeErrorCode"
      | "retryable"
      | "attemptCount"
      | "startedAt"
      | "heartbeatAt"
      | "completedAt"
      | "resultRoute"
      | "companyId"
      | "sourceId"
      | "evidenceId"
      | "scanId"
      | "analysisId"
      | "proposalId"
      | "briefId"
      | "resolvedByOperationId"
    >>,
  ) {
    const columns = new Map<string, string>([
      ["state", "state"],
      ["stage", "stage"],
      ["completedUnits", "completed_units"],
      ["totalUnits", "total_units"],
      ["message", "message"],
      ["safeErrorCode", "safe_error_code"],
      ["retryable", "retryable"],
      ["attemptCount", "attempt_count"],
      ["startedAt", "started_at"],
      ["heartbeatAt", "heartbeat_at"],
      ["completedAt", "completed_at"],
      ["resultRoute", "result_route"],
      ["companyId", "company_id"],
      ["sourceId", "source_id"],
      ["evidenceId", "evidence_id"],
      ["scanId", "scan_id"],
      ["analysisId", "analysis_id"],
      ["proposalId", "proposal_id"],
      ["briefId", "brief_id"],
      ["resolvedByOperationId", "resolved_by_operation_id"],
    ]);
    const assignments: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of columns) {
      if (!Object.hasOwn(update, key)) continue;
      assignments.push(`${column} = ?`);
      const value = update[key as keyof typeof update];
      values.push(key === "retryable" ? (value ? 1 : 0) : value);
    }
    if (!assignments.length) return;
    values.push(operationId);
    await this.db.prepare(
      `UPDATE ci_operations SET ${assignments.join(", ")} WHERE id = ?`,
    ).bind(...values).run();
  }

  async getOperation(operationId: string) {
    const row = await this.db.prepare(`
      ${operationSelect} WHERE o.id = ? LIMIT 1
    `).bind(operationId).first<Row>();
    return row ? mapOperation(row) : null;
  }

  async getOperationByCorrelationKey(correlationKey: string) {
    const row = await this.db.prepare(`${operationSelect} WHERE o.correlation_key = ? LIMIT 1`)
      .bind(correlationKey).first<Row>();
    return row ? mapOperation(row) : null;
  }

  async getLatestOperationForScan(scanId: string) {
    const row = await this.db.prepare(`
      ${operationSelect}
      WHERE o.scan_id = ?
      ORDER BY o.created_at DESC LIMIT 1
    `).bind(scanId).first<Row>();
    return row ? mapOperation(row) : null;
  }

  async discardAwaitingReview(input: {
    operationId: string;
    signalId: string;
    scanId: string | null;
    proposalId: string | null;
    userReason: string;
    pipelineVersion: string;
    policyVersion: string | null;
    completedAt: string;
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_resolution_signals (
          id, issue_id, operation_id, replacement_operation_id, chosen_action,
          outcome, user_reason, safe_error_category, pipeline_version,
          policy_version, consent_scope, created_at
        ) SELECT ?, NULL, id, NULL, 'discard_review', 'discarded', ?,
          'REVIEW_DISCARDED', ?, ?, 'structured_outcome_only', ?
        FROM ci_operations WHERE id = ? AND state = 'awaiting_review'
      `).bind(
        input.signalId,
        input.userReason,
        input.pipelineVersion,
        input.policyVersion,
        input.completedAt,
        input.operationId,
      ),
      this.db.prepare(`
        UPDATE ci_operations SET
          state = 'succeeded', stage = 'review_discarded',
          completed_units = COALESCE(total_units, completed_units),
          message = 'Review was discarded. Evidence and suggestions were retained.',
          retryable = 0, completed_at = ?, heartbeat_at = ?
        WHERE id = ? AND state = 'awaiting_review'
      `).bind(input.completedAt, input.completedAt, input.operationId),
    ];
    if (input.scanId) {
      statements.push(
        this.db.prepare(`
          UPDATE ci_company_profile_scan_runs SET status = 'completed',
            review_outcome = 'discarded', completed_at = ?
          WHERE id = ? AND status = 'pending_review'
        `).bind(input.completedAt, input.scanId),
        this.db.prepare(`
          UPDATE ci_company_field_suggestions
          SET status = 'rejected', rejection_reason = 'other', reviewed_at = ?
          WHERE scan_id = ? AND status = 'pending'
        `).bind(input.completedAt, input.scanId),
        this.db.prepare(`
          UPDATE ci_company_knowledge_candidates
          SET status = 'rejected', rejection_reason = 'other', reviewed_at = ?
          WHERE scan_id = ? AND status = 'pending'
        `).bind(input.completedAt, input.scanId),
      );
    }
    if (input.proposalId) {
      statements.push(
        this.db.prepare(`
          UPDATE ci_profile_proposal_runs SET status = 'completed',
            review_outcome = 'discarded', completed_at = ?
          WHERE id = ? AND status = 'pending_review'
        `).bind(input.completedAt, input.proposalId),
        this.db.prepare(`
          UPDATE ci_company_field_suggestions
          SET status = 'rejected', rejection_reason = 'other', reviewed_at = ?
          WHERE proposal_run_id = ? AND status = 'pending'
        `).bind(input.completedAt, input.proposalId),
      );
    }
    await this.db.batch(statements);
  }

  async listOperations(options: {
    active?: boolean;
    /** Only work that is executing now (queued or running); a scan waiting for a person's review is not. */
    working?: boolean;
    history?: boolean;
    companyId?: string;
    limit?: number;
  } = {}) {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.active) {
      where.push("o.state IN ('queued','running','awaiting_review')");
      where.push("(o.company_id IS NULL OR c.status = 'active')");
    }
    if (options.working) {
      where.push("o.state IN ('queued','running')");
      where.push("(o.company_id IS NULL OR c.status = 'active')");
    }
    if (options.history) {
      where.push("(o.state NOT IN ('queued','running','awaiting_review') OR c.status = 'archived')");
    }
    if (options.companyId) {
      where.push("o.company_id = ?");
      values.push(options.companyId);
    }
    values.push(Math.min(200, Math.max(1, options.limit ?? 100)));
    const result = await this.db.prepare(`
      ${operationSelect}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY
        ${options.history ? "" : "CASE o.state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'awaiting_review' THEN 2 ELSE 3 END,"}
        o.created_at DESC, o.id DESC
      LIMIT ?
    `).bind(...values).all<Row>();
    return result.results.map(mapOperation);
  }

  async reconcileStaleOperations(now: string) {
    const result = await this.db.prepare(`
      UPDATE ci_operations SET
        state = 'stale',
        stage = 'reconciliation',
        message = 'This request-owned task stopped heartbeating and needs a safe retry.',
        safe_error_code = 'OPERATION_HEARTBEAT_STALE',
        retryable = 1,
        completed_at = ?
      WHERE state IN ('queued','running')
        AND datetime(COALESCE(heartbeat_at, started_at, created_at)) <= datetime(?, '-15 minutes')
    `).bind(now, now).run();
    await this.failStaleProfileScans({ now });
    return Number(result.meta.changes ?? 0);
  }

  async upsertScanManifest(entries: CiScanManifestEntry[]) {
    if (!entries.length) return;
    await this.db.batch(entries.map((entry) => this.db.prepare(`
      INSERT INTO ci_scan_manifest (
        id, scan_id, requested_url, final_url, aliases_json, source_class,
        access_mode, decision, score_json, collection_status, safe_error_code,
        evidence_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scan_id, requested_url) DO UPDATE SET
        final_url = excluded.final_url,
        aliases_json = excluded.aliases_json,
        source_class = excluded.source_class,
        access_mode = excluded.access_mode,
        decision = excluded.decision,
        score_json = excluded.score_json,
        collection_status = excluded.collection_status,
        safe_error_code = excluded.safe_error_code,
        evidence_id = COALESCE(excluded.evidence_id, ci_scan_manifest.evidence_id)
    `).bind(
      entry.id,
      entry.scanId,
      entry.requestedUrl,
      entry.finalUrl,
      JSON.stringify(entry.aliases),
      entry.sourceClass,
      entry.accessMode,
      entry.decision,
      JSON.stringify(entry.score),
      entry.collectionStatus,
      entry.safeErrorCode,
      entry.evidenceId,
      entry.createdAt,
    )));
  }

  async linkEvidenceAlias(input: {
    evidenceId: string;
    requestedUrl: string;
    finalUrl: string;
    scanId: string | null;
    createdAt: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_evidence_aliases (
        evidence_id, requested_url, final_url, scan_id, created_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(evidence_id, requested_url) DO NOTHING
    `).bind(
      input.evidenceId,
      input.requestedUrl,
      input.finalUrl,
      input.scanId,
      input.createdAt,
    ).run();
  }

  async listScanManifest(scanId: string) {
    const result = await this.db.prepare(`
      SELECT id, scan_id AS scanId, requested_url AS requestedUrl,
        final_url AS finalUrl, aliases_json AS aliasesJson,
        source_class AS sourceClass, access_mode AS accessMode, decision,
        score_json AS scoreJson, collection_status AS collectionStatus,
        safe_error_code AS safeErrorCode, evidence_id AS evidenceId,
        created_at AS createdAt
      FROM ci_scan_manifest WHERE scan_id = ? ORDER BY created_at, requested_url
    `).bind(scanId).all<Row>();
    return result.results.map((row): CiScanManifestEntry => ({
      id: String(row.id),
      scanId: String(row.scanId),
      requestedUrl: String(row.requestedUrl),
      finalUrl: text(row.finalUrl),
      aliases: json(row.aliasesJson, []),
      sourceClass: String(row.sourceClass) as CiScanManifestEntry["sourceClass"],
      accessMode: String(row.accessMode) as CiScanManifestEntry["accessMode"],
      decision: String(row.decision) as CiScanManifestEntry["decision"],
      score: json(row.scoreJson, {}),
      collectionStatus: String(row.collectionStatus),
      safeErrorCode: text(row.safeErrorCode),
      evidenceId: text(row.evidenceId),
      createdAt: String(row.createdAt),
    }));
  }

  async getSourceCandidate(id: string) {
    const row = await this.db.prepare(`
      SELECT m.scan_id AS scanId, r.company_id AS companyId
      FROM ci_scan_manifest m JOIN ci_company_profile_scan_runs r ON r.id = m.scan_id
      WHERE m.id = ? LIMIT 1
    `).bind(id).first<Row>();
    if (!row) return null;
    const entry = (await this.listScanManifest(String(row.scanId))).find((item) => item.id === id);
    return entry ? { ...entry, companyId: String(row.companyId) } : null;
  }

  async decideSourceCandidate(id: string, decision: "monitor" | "ignore") {
    await this.db.prepare("UPDATE ci_scan_manifest SET decision = ? WHERE id = ?").bind(decision, id).run();
  }

  async recordOperationalIssue(input: {
    id: string;
    eventId: string;
    fingerprint: string;
    issueType: string;
    companyId: string | null;
    sourceId?: string | null;
    evidenceId?: string | null;
    scanId?: string | null;
    analysisId?: string | null;
    proposalId?: string | null;
    stage: string;
    safeErrorCode: string;
    preservedWork: string;
    failedWork: string;
    retryability: string;
    primaryAction: string;
    primaryActionRoute: string;
    alternativeActions: Array<{ label: string; route?: string; action?: string }>;
    operationId?: string | null;
    canonicalUrl?: string | null;
    safeDetails?: Record<string, unknown>;
    pipelineVersion?: string | null;
    policyVersion?: string | null;
    occurredAt: string;
  }) {
    await this.db.batch([
      this.db.prepare(`
        INSERT INTO ci_operational_issues (
          id, fingerprint, issue_type, company_id, source_id, evidence_id,
          scan_id, analysis_id, proposal_id, stage, safe_error_code, status,
          occurrence_count, preserved_work, failed_work, retryability,
          primary_action, primary_action_route, alternative_actions_json,
          first_seen_at, last_seen_at, last_operation_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(fingerprint) DO UPDATE SET
          status = 'open',
          occurrence_count = ci_operational_issues.occurrence_count + 1,
          company_id = COALESCE(excluded.company_id, ci_operational_issues.company_id),
          source_id = COALESCE(excluded.source_id, ci_operational_issues.source_id),
          evidence_id = COALESCE(excluded.evidence_id, ci_operational_issues.evidence_id),
          scan_id = COALESCE(excluded.scan_id, ci_operational_issues.scan_id),
          analysis_id = COALESCE(excluded.analysis_id, ci_operational_issues.analysis_id),
          proposal_id = COALESCE(excluded.proposal_id, ci_operational_issues.proposal_id),
          stage = excluded.stage,
          safe_error_code = excluded.safe_error_code,
          last_seen_at = excluded.last_seen_at,
          last_operation_id = excluded.last_operation_id,
          preserved_work = excluded.preserved_work,
          failed_work = excluded.failed_work,
          retryability = excluded.retryability,
          primary_action = excluded.primary_action,
          primary_action_route = excluded.primary_action_route,
          alternative_actions_json = excluded.alternative_actions_json,
          resolved_at = NULL,
          resolved_by_operation_id = NULL,
          resolution_summary = NULL
      `).bind(
        input.id,
        input.fingerprint,
        input.issueType,
        input.companyId,
        input.sourceId ?? null,
        input.evidenceId ?? null,
        input.scanId ?? null,
        input.analysisId ?? null,
        input.proposalId ?? null,
        input.stage,
        input.safeErrorCode,
        input.preservedWork,
        input.failedWork,
        input.retryability,
        input.primaryAction,
        input.primaryActionRoute,
        JSON.stringify(input.alternativeActions),
        input.occurredAt,
        input.occurredAt,
        input.operationId ?? null,
      ),
      this.db.prepare(`
        INSERT INTO ci_issue_events (
          id, issue_id, operation_id, stage, safe_error_code, canonical_url,
          safe_details_json, pipeline_version, policy_version, occurred_at
        ) SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?
          FROM ci_operational_issues WHERE fingerprint = ?
      `).bind(
        input.eventId,
        input.operationId ?? null,
        input.stage,
        input.safeErrorCode,
        input.canonicalUrl ?? null,
        JSON.stringify(input.safeDetails ?? {}),
        input.pipelineVersion ?? null,
        input.policyVersion ?? null,
        input.occurredAt,
        input.fingerprint,
      ),
    ]);
  }

  async getIssueCounts() {
    const row = await this.db.prepare(`
      SELECT
        SUM(CASE WHEN oi.issue_type = 'source' THEN 1 ELSE 0 END) AS source,
        SUM(CASE WHEN oi.issue_type = 'scan' THEN 1 ELSE 0 END) AS scan,
        SUM(CASE WHEN oi.issue_type IN ('analysis','profile_extraction') THEN 1 ELSE 0 END) AS analysis,
        SUM(CASE WHEN oi.issue_type = 'slack' THEN 1 ELSE 0 END) AS slack
      FROM ci_operational_issues oi
      LEFT JOIN ci_companies c ON c.id = oi.company_id
      WHERE oi.status = 'open' AND (c.status = 'active' OR (oi.company_id IS NULL AND oi.issue_type = 'slack'))
    `).first<Row>();
    const review = await this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM ci_company_profile_scan_runs r
          JOIN ci_companies c ON c.id = r.company_id
          WHERE r.status = 'pending_review' AND c.status = 'active')
        + (SELECT COUNT(*) FROM ci_profile_proposal_runs p
          JOIN ci_companies c ON c.id = p.company_id
          WHERE p.status = 'pending_review' AND c.status = 'active') AS count
    `).first<Row>();
    return {
      source: number(row?.source),
      scan: number(row?.scan),
      analysis: number(row?.analysis),
      slack: number(row?.slack),
      review: number(review?.count),
    };
  }

  async listOperationalIssues(options: {
    category?: string;
    includeResolved?: boolean;
    limit?: number;
  } = {}) {
    // Slack failures belong to a person, not a company, so they have no company row to be active.
    const where = ["(c.status = 'active' OR (oi.company_id IS NULL AND oi.issue_type = 'slack'))"];
    const values: unknown[] = [];
    if (!options.includeResolved) where.push("oi.status = 'open'");
    if (options.category && options.category !== "all") {
      if (options.category === "analysis") {
        where.push("oi.issue_type IN ('analysis','profile_extraction')");
      } else {
        where.push("oi.issue_type = ?");
        values.push(options.category);
      }
    }
    values.push(Math.min(200, Math.max(1, options.limit ?? 100)));
    const result = await this.db.prepare(`
      SELECT oi.*, c.name AS companyName
      FROM ci_operational_issues oi
      LEFT JOIN ci_companies c ON c.id = oi.company_id
      WHERE ${where.join(" AND ")}
      ORDER BY oi.last_seen_at DESC LIMIT ?
    `).bind(...values).all<Row>();
    return Promise.all(result.results.map(async (row): Promise<CiOperationalIssue> => {
      const [events, resolutions] = await Promise.all([
        this.db.prepare(`
          SELECT id, operation_id AS operationId, stage,
            safe_error_code AS safeErrorCode, canonical_url AS canonicalUrl,
            safe_details_json AS safeDetailsJson, occurred_at AS occurredAt
          FROM ci_issue_events WHERE issue_id = ? ORDER BY occurred_at DESC
        `).bind(String(row.id)).all<Row>(),
        this.db.prepare(`
          SELECT id, chosen_action AS chosenAction, outcome,
            user_reason AS userReason, created_at AS createdAt
          FROM ci_resolution_signals WHERE issue_id = ? ORDER BY created_at DESC
        `).bind(String(row.id)).all<Row>(),
      ]);
      return {
        id: String(row.id),
        fingerprint: String(row.fingerprint),
        issueType: String(row.issue_type),
        companyId: text(row.company_id),
        companyName: text(row.companyName),
        sourceId: text(row.source_id),
        evidenceId: text(row.evidence_id),
        scanId: text(row.scan_id),
        analysisId: text(row.analysis_id),
        proposalId: text(row.proposal_id),
        stage: String(row.stage),
        safeErrorCode: String(row.safe_error_code),
        status: String(row.status) as CiOperationalIssue["status"],
        occurrenceCount: number(row.occurrence_count),
        preservedWork: String(row.preserved_work),
        failedWork: String(row.failed_work),
        retryability: String(row.retryability),
        primaryAction: String(row.primary_action),
        primaryActionRoute: String(row.primary_action_route),
        alternativeActions: json(row.alternative_actions_json, []),
        firstSeenAt: String(row.first_seen_at),
        lastSeenAt: String(row.last_seen_at),
        lastOperationId: text(row.last_operation_id),
        resolvedAt: text(row.resolved_at),
        resolvedByOperationId: text(row.resolved_by_operation_id),
        resolutionSummary: text(row.resolution_summary),
        events: events.results.map((event) => ({
          id: String(event.id),
          operationId: text(event.operationId),
          occurredAt: String(event.occurredAt),
          stage: String(event.stage),
          safeErrorCode: String(event.safeErrorCode),
          canonicalUrl: text(event.canonicalUrl),
          safeDetails: json(event.safeDetailsJson, {}),
        })),
        resolutions: resolutions.results.map((resolution) => ({
          id: String(resolution.id),
          chosenAction: String(resolution.chosenAction),
          outcome: String(resolution.outcome),
          userReason: text(resolution.userReason),
          createdAt: String(resolution.createdAt),
        })),
      };
    }));
  }

  /** Open issues whose fingerprint starts with a prefix (one issue per unreadable new page). */
  async openIssueIdsByFingerprintPrefix(prefix: string) {
    const { results } = await this.db.prepare("SELECT id, fingerprint FROM ci_operational_issues WHERE status = 'open' AND substr(fingerprint, 1, ?) = ?")
      .bind(prefix.length, prefix).all<Row>();
    return results.map((row) => ({ id: String(row.id), fingerprint: String(row.fingerprint) }));
  }

  async findOpenOperationalIssueIds(options: {
    issueTypes?: string[];
    companyId?: string;
    sourceId?: string;
    evidenceId?: string;
  }) {
    const where = ["status = 'open'"];
    const values: unknown[] = [];
    if (options.issueTypes?.length) {
      where.push(`issue_type IN (${options.issueTypes.map(() => "?").join(",")})`);
      values.push(...options.issueTypes);
    }
    if (options.companyId) {
      where.push("company_id = ?");
      values.push(options.companyId);
    }
    if (options.sourceId) {
      where.push("source_id = ?");
      values.push(options.sourceId);
    }
    if (options.evidenceId) {
      where.push("evidence_id = ?");
      values.push(options.evidenceId);
    }
    const result = await this.db.prepare(`
      SELECT id FROM ci_operational_issues
      WHERE ${where.join(" AND ")}
      ORDER BY last_seen_at
    `).bind(...values).all<Row>();
    return result.results.map((row) => String(row.id));
  }

  async resolveOperationalIssue(input: {
    issueId: string;
    signalId: string;
    operationId?: string | null;
    replacementOperationId?: string | null;
    chosenAction: string;
    outcome: string;
    userReason?: string | null;
    policyVersion?: string | null;
    pipelineVersion?: string | null;
    createdAt: string;
    terminal: boolean;
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_resolution_signals (
          id, issue_id, operation_id, replacement_operation_id, chosen_action,
          outcome, user_reason, pipeline_version, policy_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        input.signalId,
        input.issueId,
        input.operationId ?? null,
        input.replacementOperationId ?? null,
        input.chosenAction,
        input.outcome,
        input.userReason ?? null,
        input.pipelineVersion ?? null,
        input.policyVersion ?? null,
        input.createdAt,
      ),
    ];
    if (input.terminal) {
      statements.push(this.db.prepare(`
        UPDATE ci_operational_issues SET
          status = CASE WHEN ? = 'acknowledged' THEN 'acknowledged' ELSE 'resolved' END,
          resolved_at = ?, resolved_by_operation_id = ?,
          resolution_summary = ?
        WHERE id = ? AND status = 'open'
      `).bind(
        input.outcome,
        input.createdAt,
        input.replacementOperationId ?? input.operationId ?? null,
        input.userReason ?? input.chosenAction,
        input.issueId,
      ));
    }
    await this.db.batch(statements);
  }

  async nextProfileProposalVersion(evidenceId: string) {
    const row = await this.db.prepare(`
      SELECT MAX(version) AS version FROM ci_profile_proposal_runs WHERE evidence_id = ?
    `).bind(evidenceId).first<Row>();
    return number(row?.version) + 1;
  }

  async createProfileProposalRun(proposal: CiProfileProposalRun) {
    await this.db.prepare(`
      INSERT INTO ci_profile_proposal_runs (
        id, operation_id, company_id, evidence_id, annotation_id, user_context,
        company_updated_at, version, status, task_id, feedback_token, provider_id,
        model_id, policy_version, instruction_version, schema_version,
        safe_error_code, unresolved_reason, review_outcome, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      proposal.id,
      proposal.operationId,
      proposal.companyId,
      proposal.evidenceId,
      proposal.annotationId,
      proposal.userContext,
      proposal.companyUpdatedAt,
      proposal.version,
      proposal.status,
      proposal.taskId,
      proposal.feedbackToken,
      proposal.providerId,
      proposal.modelId,
      proposal.policyVersion,
      proposal.instructionVersion,
      proposal.schemaVersion,
      proposal.safeErrorCode,
      proposal.unresolvedReason,
      proposal.reviewOutcome,
      proposal.createdAt,
      proposal.completedAt,
    ).run();
  }

  async updateProfileProposalRun(
    proposalId: string,
    update: Partial<Pick<
      CiProfileProposalRun,
      | "status"
      | "taskId"
      | "feedbackToken"
      | "providerId"
      | "modelId"
      | "policyVersion"
      | "safeErrorCode"
      | "unresolvedReason"
      | "reviewOutcome"
      | "completedAt"
    >>,
  ) {
    const columns = new Map<string, string>([
      ["status", "status"],
      ["taskId", "task_id"],
      ["feedbackToken", "feedback_token"],
      ["providerId", "provider_id"],
      ["modelId", "model_id"],
      ["policyVersion", "policy_version"],
      ["safeErrorCode", "safe_error_code"],
      ["unresolvedReason", "unresolved_reason"],
      ["reviewOutcome", "review_outcome"],
      ["completedAt", "completed_at"],
    ]);
    const assignments: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of columns) {
      if (!Object.hasOwn(update, key)) continue;
      assignments.push(`${column} = ?`);
      values.push(update[key as keyof typeof update]);
    }
    if (!assignments.length) return;
    values.push(proposalId);
    await this.db.prepare(`
      UPDATE ci_profile_proposal_runs SET ${assignments.join(", ")} WHERE id = ?
    `).bind(...values).run();
  }

  private async hydrateProfileProposal(row: Row) {
    const suggestions = await this.db.prepare(`
      SELECT id, scan_id AS scanId, proposal_run_id AS proposalRunId,
        company_id AS companyId, field_name AS fieldName, operation,
        suggested_value_json AS suggestedValueJson, confidence, rationale,
        evidence_references_json AS evidenceReferencesJson, status,
        rejection_reason AS rejectionReason,
        reviewed_at AS reviewedAt, applied_at AS appliedAt, created_at AS createdAt
      FROM ci_company_field_suggestions
      WHERE proposal_run_id = ? ORDER BY created_at, id
    `).bind(String(row.id)).all<Row>();
    return {
      id: String(row.id),
      operationId: String(row.operationId),
      companyId: String(row.companyId),
      evidenceId: String(row.evidenceId),
      annotationId: text(row.annotationId),
      userContext: text(row.userContext),
      companyUpdatedAt: String(row.companyUpdatedAt),
      version: number(row.version),
      status: String(row.status) as CiProfileProposalRun["status"],
      taskId: text(row.taskId),
      feedbackToken: text(row.feedbackToken),
      providerId: text(row.providerId),
      modelId: text(row.modelId),
      policyVersion: text(row.policyVersion),
      instructionVersion: String(row.instructionVersion),
      schemaVersion: String(row.schemaVersion),
      safeErrorCode: text(row.safeErrorCode),
      unresolvedReason: text(row.unresolvedReason),
      reviewOutcome: text(row.reviewOutcome),
      createdAt: String(row.createdAt),
      completedAt: text(row.completedAt),
      suggestions: suggestions.results.map(mapCompanySuggestion),
    } satisfies CiProfileProposalRun;
  }

  async getProfileProposal(proposalId: string) {
    const row = await this.db.prepare(`
      SELECT id, operation_id AS operationId, company_id AS companyId,
        evidence_id AS evidenceId, annotation_id AS annotationId,
        user_context AS userContext, company_updated_at AS companyUpdatedAt,
        version, status, task_id AS taskId, feedback_token AS feedbackToken,
        provider_id AS providerId, model_id AS modelId,
        policy_version AS policyVersion, instruction_version AS instructionVersion,
        schema_version AS schemaVersion, safe_error_code AS safeErrorCode,
        unresolved_reason AS unresolvedReason, review_outcome AS reviewOutcome,
        created_at AS createdAt, completed_at AS completedAt
      FROM ci_profile_proposal_runs WHERE id = ? LIMIT 1
    `).bind(proposalId).first<Row>();
    return row ? this.hydrateProfileProposal(row) : null;
  }

  async listProfileProposals(options: { companyId?: string; evidenceId?: string } = {}) {
    const where: string[] = [];
    const values: unknown[] = [];
    if (options.companyId) {
      where.push("company_id = ?");
      values.push(options.companyId);
    }
    if (options.evidenceId) {
      where.push("evidence_id = ?");
      values.push(options.evidenceId);
    }
    const result = await this.db.prepare(`
      SELECT id, operation_id AS operationId, company_id AS companyId,
        evidence_id AS evidenceId, annotation_id AS annotationId,
        user_context AS userContext, company_updated_at AS companyUpdatedAt,
        version, status, task_id AS taskId, feedback_token AS feedbackToken,
        provider_id AS providerId, model_id AS modelId,
        policy_version AS policyVersion, instruction_version AS instructionVersion,
        schema_version AS schemaVersion, safe_error_code AS safeErrorCode,
        unresolved_reason AS unresolvedReason, review_outcome AS reviewOutcome,
        created_at AS createdAt, completed_at AS completedAt
      FROM ci_profile_proposal_runs
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY created_at DESC
    `).bind(...values).all<Row>();
    return Promise.all(result.results.map((row) => this.hydrateProfileProposal(row)));
  }

  async applyEvidenceProfileProposalReview(input: {
    companyId: string;
    proposalId: string;
    operationId: string;
    evidenceId: string;
    expectedUpdatedAt: string;
    updatedAt: string;
    revisionId: string;
    before: CiCompanyProfile;
    after: CiCompanyProfile;
    slug: string;
    reviewOutcome: string;
    reviewedBy: string;
    validatedFields?: string[];
    decisions: Array<{
      suggestionId: string;
      status: "applied" | "edited" | "rejected";
      suggestedValue: string | string[];
      applied: boolean;
      fieldName: string;
      rejectionReason?: string | null;
    }>;
    provenanceIds: string[];
  }) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`
        INSERT INTO ci_company_profile_revisions (
          id, company_id, source, scan_id, proposal_run_id,
          before_profile_json, after_profile_json, created_at
        ) VALUES (
          ?, (SELECT id FROM ci_companies WHERE id = ? AND updated_at = ?),
          'evidence_proposal', NULL, ?, ?, ?, ?
        )
      `).bind(
        input.revisionId,
        input.companyId,
        input.expectedUpdatedAt,
        input.proposalId,
        profileJson(input.before),
        profileJson(input.after),
        input.updatedAt,
      ),
      this.db.prepare(`
        UPDATE ci_companies SET name = ?, slug = ?, legal_entities_json = ?,
          website_url = ?, product_urls_json = ?, social_urls_json = ?,
          notes = ?, validated_fields_json = ?, updated_at = ?
        WHERE id = ? AND updated_at = ?
      `).bind(
        input.after.name,
        input.slug,
        JSON.stringify(input.after.legalEntities),
        input.after.websiteUrl,
        JSON.stringify(input.after.productUrls),
        JSON.stringify(input.after.socialUrls),
        input.after.notes,
        JSON.stringify(input.validatedFields ?? []),
        input.updatedAt,
        input.companyId,
        input.expectedUpdatedAt,
      ),
    ];
    let provenanceIndex = 0;
    for (const decision of input.decisions) {
      statements.push(this.db.prepare(`
        UPDATE ci_company_field_suggestions
        SET status = ?, suggested_value_json = ?, rejection_reason = ?, reviewed_at = ?, applied_at = ?
        WHERE id = ? AND proposal_run_id = ? AND company_id = ? AND status = 'pending'
      `).bind(
        decision.status,
        JSON.stringify(decision.suggestedValue),
        decision.rejectionReason ?? null,
        input.updatedAt,
        decision.applied ? input.updatedAt : null,
        decision.suggestionId,
        input.proposalId,
        input.companyId,
      ));
      if (decision.applied) {
        statements.push(this.db.prepare(`
          INSERT INTO ci_profile_field_provenance (
            id, revision_id, company_id, field_name, evidence_id,
            proposal_run_id, suggestion_id, applied_value_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          input.provenanceIds[provenanceIndex],
          input.revisionId,
          input.companyId,
          decision.fieldName,
          input.evidenceId,
          input.proposalId,
          decision.suggestionId,
          JSON.stringify(decision.suggestedValue),
          input.updatedAt,
        ));
        provenanceIndex += 1;
      }
    }
    statements.push(
      this.db.prepare(`
        UPDATE ci_profile_proposal_runs SET status = 'completed',
          review_outcome = ?, completed_at = ?
        WHERE id = ? AND company_id = ? AND status = 'pending_review'
      `).bind(
        input.reviewOutcome,
        input.updatedAt,
        input.proposalId,
        input.companyId,
      ),
      this.db.prepare(`
        INSERT INTO ci_evidence_workflow_state (
          evidence_id, reviewed_at, reviewed_by, profile_linked_at,
          latest_proposal_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(evidence_id) DO UPDATE SET
          reviewed_at = excluded.reviewed_at,
          reviewed_by = excluded.reviewed_by,
          profile_linked_at = COALESCE(excluded.profile_linked_at, ci_evidence_workflow_state.profile_linked_at),
          latest_proposal_id = excluded.latest_proposal_id,
          updated_at = excluded.updated_at
      `).bind(
        input.evidenceId,
        input.updatedAt,
        input.reviewedBy,
        input.decisions.some((decision) => decision.applied) ? input.updatedAt : null,
        input.proposalId,
        input.updatedAt,
      ),
      this.db.prepare(`
        UPDATE ci_operations SET state = 'succeeded', stage = 'review_completed',
          completed_units = COALESCE(total_units, completed_units),
          message = ?, completed_at = ?, heartbeat_at = ?,
          result_route = ?
        WHERE id = ? AND state = 'awaiting_review'
      `).bind(
        input.decisions.some((decision) => decision.applied)
          ? "Profile changes were reviewed and linked to immutable evidence."
          : "The proposal was reviewed; no profile fields were applied.",
        input.updatedAt,
        input.updatedAt,
        `/competitive-intelligence/companies/${input.companyId}#profile-review`,
        input.operationId,
      ),
    );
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
          "The company changed after this proposal. Review it against the latest profile.",
          "COMPANY_PROPOSAL_REVIEW_CONFLICT",
          409,
        );
      }
      throw error;
    }
  }

  async getAnnotationForEvidence(annotationId: string, evidenceId: string) {
    const row = await this.db.prepare(`
      SELECT id, body, created_at AS createdAt FROM ci_annotations
      WHERE id = ? AND entity_type = 'evidence' AND entity_id = ? LIMIT 1
    `).bind(annotationId, evidenceId).first<Row>();
    return row
      ? { id: String(row.id), body: String(row.body), createdAt: String(row.createdAt) }
      : null;
  }

  /** Governance (regulator / standards body) evidence with its latest active insight and triage state. */
  async listGovernanceUpdates(options: { limit?: number } = {}): Promise<CiGovernanceUpdate[]> {
    const result = await this.db.prepare(`
      SELECT e.id AS evidenceId, e.company_id AS companyId, c.name AS companyName,
        e.title, substr(e.normalized_content, 1, 300) AS opening,
        e.published_at AS publishedAt, e.retrieved_at AS retrievedAt,
        e.original_url AS originalUrl, s.label AS sourceLabel,
        e.is_official_source AS isOfficialSource,
        COALESCE(ws.review_status, 'new') AS reviewStatus, ws.impact,
        i.id AS insightId, i.summary, i.effective_date AS effectiveDate, i.implications_json AS implicationsJson,
        i.jurisdiction, i.applicability, i.compliance_type AS complianceType,
        (SELECT GROUP_CONCAT(t.label, '||')
          FROM ci_evidence_classifications ec
          JOIN ci_taxonomy_terms t ON t.id = ec.term_id AND t.dimension = 'topic'
          WHERE ec.evidence_id = e.id) AS categories
      FROM ci_evidence e
      JOIN ci_companies c ON c.id = e.company_id
        AND c.category = 'industry_governance' AND c.status = 'active'
      LEFT JOIN ci_evidence_workflow_state ws ON ws.evidence_id = e.id
      LEFT JOIN ci_sources s ON s.id = e.source_id
      LEFT JOIN ci_insights i ON i.id = (
        SELECT i2.id FROM ci_insights i2
        JOIN ci_analyses a ON a.id = i2.analysis_id
        WHERE a.evidence_id = e.id AND i2.status = 'active' AND i2.archived_at IS NULL
        ORDER BY i2.generated_at DESC LIMIT 1)
      WHERE e.duplicate_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        -- Profile-scan discovery reports describe the regulator, they are not regulatory updates.
        AND NOT (json_valid(e.metadata_json) AND json_extract(e.metadata_json, '$.acquisition') = 'search_grounded_discovery'
          AND json_extract(e.metadata_json, '$.asked_in') IS NULL)
      ORDER BY COALESCE(e.published_at, e.retrieved_at) DESC
      LIMIT ?
    `).bind(Math.min(300, Math.max(1, options.limit ?? 200))).all<Row>();
    return result.results.map((row) => ({
      evidenceId: String(row.evidenceId),
      companyId: String(row.companyId),
      companyName: String(row.companyName),
      title: regulatorUpdateTitle(String(row.title), text(row.opening)),
      publishedAt: text(row.publishedAt),
      retrievedAt: String(row.retrievedAt),
      originalUrl: text(row.originalUrl),
      sourceLabel: text(row.sourceLabel),
      isOfficialSource: Number(row.isOfficialSource ?? 0) === 1,
      reviewStatus: String(row.reviewStatus) as CiGovernanceUpdate["reviewStatus"],
      impact: text(row.impact) as CiGovernanceUpdate["impact"],
      insightId: text(row.insightId),
      summary: text(row.summary),
      effectiveDate: text(row.effectiveDate),
      jurisdiction: text(row.jurisdiction),
      applicability: text(row.applicability),
      complianceType: text(row.complianceType) as CiGovernanceUpdate["complianceType"],
      implications: json(row.implicationsJson, []),
      categories: text(row.categories)?.split("||").filter(Boolean) ?? [],
    }));
  }

  async hostOverrideActive(host: string, now: number) {
    const row = await this.db.prepare("SELECT override_until AS until FROM ci_host_access WHERE host = ?").bind(host).first<Row>().catch(() => null);
    return Number(row?.until ?? 0) > now;
  }

  /** Per-host memory of which route reads a host that blocks our crawler. Absent table (pre-migration) reads as no memory. */
  async getHostRoute(host: string): Promise<HostRouteEntry | null> {
    const row = await this.db.prepare(
      "SELECT host, state, last_route AS lastRoute, blocked_code AS blockedCode, blocked_since AS blockedSince, next_direct_retry_at AS nextDirectRetryAt FROM ci_host_routes WHERE host = ?",
    ).bind(host).first<Row>().catch(() => null);
    if (!row) return null;
    return {
      host: String(row.host),
      state: row.state === "blocked" ? "blocked" : "ok",
      lastRoute: (text(row.lastRoute) as HostRouteEntry["lastRoute"]) ?? null,
      blockedCode: text(row.blockedCode),
      blockedSince: text(row.blockedSince),
      nextDirectRetryAt: text(row.nextDirectRetryAt),
    };
  }

  async recordHostRoute(input: {
    host: string;
    state: "blocked" | "ok";
    lastRoute: string | null;
    blockedCode: string | null;
    directAttempted: boolean;
    nextDirectRetryAt: string | null;
    tried: unknown;
    now: string;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_host_routes (host, state, last_route, blocked_code, blocked_since, last_direct_attempt_at, next_direct_retry_at, tried_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(host) DO UPDATE SET
        state = excluded.state,
        last_route = excluded.last_route,
        blocked_code = excluded.blocked_code,
        blocked_since = CASE
          WHEN excluded.state = 'ok' THEN NULL
          ELSE COALESCE(ci_host_routes.blocked_since, excluded.blocked_since) END,
        last_direct_attempt_at = COALESCE(excluded.last_direct_attempt_at, ci_host_routes.last_direct_attempt_at),
        next_direct_retry_at = excluded.next_direct_retry_at,
        tried_json = excluded.tried_json,
        updated_at = excluded.updated_at
    `).bind(
      input.host, input.state, input.lastRoute, input.blockedCode,
      input.state === "blocked" ? input.now : null,
      input.directAttempted ? input.now : null,
      input.nextDirectRetryAt, JSON.stringify(input.tried ?? null), input.now,
    ).run().catch(() => null);
  }

  async storedEvidenceUrls(companyId: string) {
    const result = await this.db.prepare("SELECT canonical_url AS canonicalUrl, original_url AS originalUrl FROM ci_evidence WHERE company_id = ?").bind(companyId).all<Row>();
    return new Set(result.results.flatMap((row) => [text(row.canonicalUrl), text(row.originalUrl)]).filter((url): url is string => Boolean(url)));
  }

  /** Stored evidence by address (final and original), so a detected link can point at what is already captured. */
  async storedEvidenceIdsByUrl(companyId: string, urls?: string[]) {
    // Asked about particular addresses (with and without a trailing slash), only those rows are read.
    const wanted = urls ? [...new Set(urls.flatMap((url) => [url, url.endsWith("/") ? url.slice(0, -1) : `${url}/`]))].slice(0, 60) : null;
    if (wanted && !wanted.length) return new Map<string, string>();
    const marks = wanted ? wanted.map(() => "?").join(",") : "";
    const result = await this.db.prepare(`SELECT id, canonical_url AS canonicalUrl, original_url AS originalUrl FROM ci_evidence WHERE company_id = ?${wanted ? ` AND (canonical_url IN (${marks}) OR original_url IN (${marks}))` : ""} ORDER BY retrieved_at DESC`)
      .bind(companyId, ...(wanted ?? []), ...(wanted ?? [])).all<Row>();
    const map = new Map<string, string>();
    for (const row of result.results) for (const url of [text(row.canonicalUrl), text(row.originalUrl)]) if (url && !map.has(url)) map.set(url, String(row.id));
    return map;
  }

  /** Records a person's triage of a regulatory update. Only the fields passed are changed. */
  async setEvidenceReviewState(input: {
    evidenceId: string;
    reviewStatus?: CiGovernanceUpdate["reviewStatus"];
    impact?: CiGovernanceUpdate["impact"];
    now: string;
  }) {
    const impactGiven = input.impact !== undefined;
    await this.db.prepare(`
      INSERT INTO ci_evidence_workflow_state (evidence_id, review_status, impact, updated_at)
      VALUES (?, COALESCE(?, 'new'), ?, ?)
      ON CONFLICT(evidence_id) DO UPDATE SET
        review_status = COALESCE(?, ci_evidence_workflow_state.review_status),
        impact = CASE WHEN ? = 1 THEN ? ELSE ci_evidence_workflow_state.impact END,
        updated_at = excluded.updated_at
    `).bind(
      input.evidenceId, input.reviewStatus ?? null, input.impact ?? null, input.now,
      input.reviewStatus ?? null, impactGiven ? 1 : 0, input.impact ?? null,
    ).run();
  }

  async markEvidenceReviewed(input: {
    evidenceId: string;
    reviewedAt: string;
    reviewedBy: string;
    latestProposalId: string;
    profileLinkedAt?: string | null;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_evidence_workflow_state (
        evidence_id, reviewed_at, reviewed_by, profile_linked_at,
        latest_proposal_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(evidence_id) DO UPDATE SET
        reviewed_at = excluded.reviewed_at,
        reviewed_by = excluded.reviewed_by,
        profile_linked_at = COALESCE(excluded.profile_linked_at, ci_evidence_workflow_state.profile_linked_at),
        latest_proposal_id = excluded.latest_proposal_id,
        updated_at = excluded.updated_at
    `).bind(
      input.evidenceId,
      input.reviewedAt,
      input.reviewedBy,
      input.profileLinkedAt ?? null,
      input.latestProposalId,
      input.reviewedAt,
    ).run();
  }

  async insertArchiveRetrieval(input: {
    id: string;
    operationId: string;
    issueId: string | null;
    companyId: string;
    originalTargetUrl: string;
    snapshotUrl: string;
    archiveHost: string;
    snapshotAt: string | null;
    retrievedAt: string;
    initiatedBy: string;
    evidenceId: string | null;
    resolvedIssue: boolean;
  }) {
    await this.db.prepare(`
      INSERT INTO ci_archive_retrievals (
        id, operation_id, issue_id, company_id, original_target_url,
        snapshot_url, archive_host, snapshot_at, retrieved_at,
        acquisition_method, initiated_by, evidence_id, resolved_issue
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'user_selected_public_snapshot', ?, ?, ?)
    `).bind(
      input.id,
      input.operationId,
      input.issueId,
      input.companyId,
      input.originalTargetUrl,
      input.snapshotUrl,
      input.archiveHost,
      input.snapshotAt,
      input.retrievedAt,
      input.initiatedBy,
      input.evidenceId,
      input.resolvedIssue ? 1 : 0,
    ).run();
  }

  async getHealth() {
    const row = await this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM ci_sources s JOIN ci_companies c ON c.id = s.company_id
          WHERE s.enabled = 1 AND c.status = 'active') AS sources,
        (SELECT MAX(sc.checked_at) FROM ci_source_checks sc
          JOIN ci_sources s ON s.id = sc.source_id
          JOIN ci_companies c ON c.id = s.company_id
          WHERE sc.status IN ('captured','unchanged') AND c.status = 'active') AS lastSuccess,
        (SELECT COUNT(*) FROM ci_operational_issues oi
          JOIN ci_companies c ON c.id = oi.company_id
          WHERE oi.status = 'open' AND c.status = 'active') AS unresolved
    `).first<Row>();
    return {
      configuredSources: number(row?.sources),
      lastSuccessfulCheck: text(row?.lastSuccess),
      unresolvedProcessing: number(row?.unresolved),
    };
  }
}

const repositoryCache = new Map<string, D1CompetitiveIntelligenceRepository>();

export function getCiRepository() {
  return perWorkspace(repositoryCache, () => new D1CompetitiveIntelligenceRepository());
}
