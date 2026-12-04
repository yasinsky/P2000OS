import { tableExists } from "../table-exists";
import { excludedProductKeys, isExcludedUrl } from "./company-product-overrides";
import { normalizeEvidenceText } from "./content";
import { defaultGrade, effectiveGrade } from "./grades";
import { refinedSourceClass } from "./candidate-identity";
import { classifyDiscoverySource } from "./profile-scan";
import type { CiClaimType } from "./readiness";
import { buildSourceRegister, type RegisterCandidate, type SourceRegisterRow } from "./source-register";
import type {
  ComposedDossierSection,
  DossierAudience,
  DossierCompany,
  DossierEventRow,
  DossierEvidenceRef,
  DossierEvidenceRow,
  DossierInputs,
  DossierInsightRow,
  DossierItem,
  DossierProseGroup,
  DossierSectionKey,
  DossierSignalRow,
  OptionalRows,
} from "./dossier-composition";
import type { CiCompany, CiCompanyKnowledgeItem, CiSource, CiSourceClass, CiTaxonomySlug } from "./types";
import { CI_SOURCE_CLASSES } from "./types";

/**
 * Persistence for company dossiers (migration 0032) and the read side the
 * composition needs. Tables other work packages own (ci_signals, ci_events) are
 * probed before use: when they are absent or unreadable the inputs say so and the
 * dependent sections render gap lists instead of failing.
 */

type Row = Record<string, unknown>;

/** The slice of the main repository this module uses (keeps cloudflare:workers out of here). */
export interface DossierCiRepository {
  getCompany(id: string): Promise<CiCompany | null>;
  listSources(companyId?: string, options?: { includeArchived?: boolean }): Promise<CiSource[]>;
  listCompanyKnowledgeItems(companyId: string): Promise<CiCompanyKnowledgeItem[]>;
}

export interface DossierSummary {
  id: string;
  companyId: string;
  companyName: string;
  companyStatus: "active" | "archived";
  version: number;
  status: "active" | "superseded";
  title: string;
  compositionMode: "deterministic" | "ai_prose";
  composedAt: string;
  noMaterialChange: boolean;
  sectionCount: number;
  readyCount: number;
  staleCount: number;
  gapCount: number;
}

export interface StoredDossierSection extends ComposedDossierSection {
  citations: Record<string, import("./dossier-composition").DossierCitation>;
}

export interface StoredDossier extends DossierSummary {
  markdown: string;
  operationId: string | null;
  inputs: Record<string, unknown>;
  proseReport: Record<string, unknown>;
  providerId: string | null;
  modelId: string | null;
  policyVersion: string | null;
  sections: StoredDossierSection[];
  evidence: Array<{ evidenceId: string; sectionKey: string; excerpt: string }>;
}

export interface DossierInsert {
  id: string;
  companyId: string;
  version: number;
  title: string;
  markdown: string;
  compositionMode: "deterministic" | "ai_prose";
  composedAt: string;
  operationId: string | null;
  inputs: Record<string, unknown>;
  noMaterialChange: boolean;
  supersedesId: string | null;
  companyStatus: "active" | "archived";
  proseReport: Record<string, unknown>;
  providerId: string | null;
  modelId: string | null;
  policyVersion: string | null;
  sections: Array<ComposedDossierSection & { citations: Record<string, unknown> }>;
  evidence: Array<{ sectionKey: string; evidenceId: string; excerpt: string }>;
}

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

function chunks<T>(values: T[], size = 50) {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

/** A leading excerpt that is an exact substring of the stored normalized text. */
export function leadExcerpt(normalized: string, max = 240) {
  const value = normalized.trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).trim();
}

function isSourceClass(value: unknown): value is CiSourceClass {
  return typeof value === "string" && (CI_SOURCE_CLASSES as readonly string[]).includes(value);
}

function safeClass(url: string | null): CiSourceClass {
  if (!url) return "corporate_website";
  try {
    return classifyDiscoverySource(url).sourceClass;
  } catch {
    return "corporate_website";
  }
}

function jsonUrls(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

const summarySelect = `
  SELECT d.id, d.company_id AS companyId, c.name AS companyName, c.status AS companyStatus,
    d.version, d.status, d.title, d.composition_mode AS compositionMode, d.composed_at AS composedAt,
    d.no_material_change AS noMaterialChange,
    (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id) AS sectionCount,
    (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id AND s.readiness = 'ready') AS readyCount,
    (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id AND s.stale = 1) AS staleCount,
    (SELECT COALESCE(SUM(json_array_length(s.gaps_json)), 0) FROM ci_dossier_sections s WHERE s.dossier_id = d.id AND s.section_key = 'open_gaps') AS gapCount
  FROM ci_dossiers d JOIN ci_companies c ON c.id = d.company_id
`;

function mapSummary(row: Row): DossierSummary {
  return {
    id: String(row.id),
    companyId: String(row.companyId),
    companyName: String(row.companyName),
    companyStatus: (text(row.companyStatus) ?? "active") as DossierSummary["companyStatus"],
    version: number(row.version, 1),
    status: (text(row.status) ?? "active") as DossierSummary["status"],
    title: String(row.title),
    compositionMode: (text(row.compositionMode) ?? "deterministic") as DossierSummary["compositionMode"],
    composedAt: String(row.composedAt),
    noMaterialChange: Boolean(number(row.noMaterialChange)),
    sectionCount: number(row.sectionCount),
    readyCount: number(row.readyCount),
    staleCount: number(row.staleCount),
    gapCount: number(row.gapCount),
  };
}

export class D1DossierRepository {
  constructor(readonly db: D1Database, readonly ci: DossierCiRepository) {}

  tableExists(name: string) {
    return tableExists(this.db, name);
  }

  // ---- Source register ------------------------------------------------------

  async loadRegister(options: { companyId?: string; includeArchived?: boolean } = {}): Promise<SourceRegisterRow[]> {
    const sources = await this.ci.listSources(options.companyId, { includeArchived: options.includeArchived });
    const scope = options.companyId ? "WHERE e.company_id = ?" : "";
    const bind = <T extends D1PreparedStatement>(statement: T) => (options.companyId ? statement.bind(options.companyId) : statement) as T;
    const [counts, success, manifest] = await Promise.all([
      bind(this.db.prepare(`SELECT e.source_id AS sourceId, COUNT(*) AS n FROM ci_evidence e ${scope ? `${scope} AND` : "WHERE"} e.source_id IS NOT NULL GROUP BY e.source_id`)).all<Row>(),
      bind(this.db.prepare(`SELECT k.source_id AS sourceId, MAX(k.checked_at) AS at FROM ci_source_checks k JOIN ci_sources s ON s.id = k.source_id
        WHERE k.status IN ('captured','unchanged') ${options.companyId ? "AND s.company_id = ?" : ""} GROUP BY k.source_id`)).all<Row>(),
      bind(this.db.prepare(`SELECT m.id, r.company_id AS companyId, c.name AS companyName, c.status AS companyStatus,
          c.website_url AS websiteUrl, c.product_urls_json AS productUrlsJson, c.social_urls_json AS socialUrlsJson, c.owned_domains_json AS ownedDomainsJson,
          m.requested_url AS requestedUrl, m.final_url AS finalUrl, m.source_class AS sourceClass,
          m.access_mode AS accessMode, m.decision, m.evidence_id AS evidenceId, m.created_at AS createdAt
        FROM ci_scan_manifest m
        JOIN ci_company_profile_scan_runs r ON r.id = m.scan_id
        JOIN ci_companies c ON c.id = r.company_id
        ${options.companyId ? "WHERE r.company_id = ?" : options.includeArchived ? "" : "WHERE c.status = 'active'"}
        ORDER BY m.created_at DESC LIMIT 600`)).all<Row>(),
    ]);
    const candidates: RegisterCandidate[] = manifest.results.map((row) => ({
      id: String(row.id),
      companyId: String(row.companyId),
      companyName: text(row.companyName),
      companyStatus: (text(row.companyStatus) ?? "active") as RegisterCandidate["companyStatus"],
      requestedUrl: String(row.requestedUrl),
      finalUrl: text(row.finalUrl),
      sourceClass: isSourceClass(row.sourceClass)
        ? refinedSourceClass(row.sourceClass, text(row.finalUrl) ?? String(row.requestedUrl))
        : safeClass(text(row.finalUrl) ?? text(row.requestedUrl)),
      officialUrls: text(row.websiteUrl)
        ? [text(row.websiteUrl), ...jsonUrls(row.productUrlsJson), ...jsonUrls(row.socialUrlsJson), ...jsonUrls(row.ownedDomainsJson).map((domain) => `https://${domain}`)]
        : undefined,
      accessMode: String(row.accessMode) as RegisterCandidate["accessMode"],
      decision: String(row.decision) as RegisterCandidate["decision"],
      evidenceId: text(row.evidenceId),
      createdAt: String(row.createdAt),
    }));
    return buildSourceRegister({
      sources,
      evidenceCounts: new Map(counts.results.map((row) => [String(row.sourceId), number(row.n)])),
      lastSuccess: new Map(success.results.map((row) => [String(row.sourceId), String(row.at)])),
      candidates,
    });
  }

  // ---- Composition inputs -----------------------------------------------------

  private async evidenceRefs(table: string, keyColumn: string, ids: string[]) {
    const refs = new Map<string, DossierEvidenceRef[]>();
    for (const part of chunks(ids)) {
      const marks = part.map(() => "?").join(",");
      const rows = await this.db.prepare(`
        SELECT t.${keyColumn} AS ownerId, t.evidence_id AS evidenceId, t.excerpt
        FROM ${table} t
        WHERE t.${keyColumn} IN (${marks})
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = t.evidence_id)
      `).bind(...part).all<Row>();
      for (const row of rows.results) {
        const list = refs.get(String(row.ownerId)) ?? [];
        list.push({ evidenceId: String(row.evidenceId), excerpt: String(row.excerpt ?? "") });
        refs.set(String(row.ownerId), list);
      }
    }
    return refs;
  }

  async loadSignals(companyId: string): Promise<OptionalRows<DossierSignalRow>> {
    if (!await this.tableExists("ci_signals")) return { available: false, reason: null, rows: [] };
    try {
      const rows = await this.db.prepare(`
        SELECT id, statement, claim_type AS claimType, confidence, reviewed_at AS reviewedAt
        FROM ci_signals WHERE company_id = ? AND state IN ('accepted','edited')
        ORDER BY created_at DESC LIMIT 300
      `).bind(companyId).all<Row>();
      const evidence = await this.tableExists("ci_signal_evidence")
        ? await this.evidenceRefs("ci_signal_evidence", "signal_id", rows.results.map((row) => String(row.id)))
        : new Map<string, DossierEvidenceRef[]>();
      return {
        available: true,
        reason: null,
        rows: rows.results.flatMap((row): DossierSignalRow[] => {
          const claimType = number(row.claimType);
          if (![1, 2, 3, 4].includes(claimType)) return [];
          const refs = evidence.get(String(row.id)) ?? [];
          // A signal without a live evidence span cannot be cited.
          if (!refs.length) return [];
          return [{ id: String(row.id), statement: String(row.statement), claimType: claimType as CiClaimType, confidence: row.confidence == null ? null : number(row.confidence), unreviewed: row.reviewedAt == null, evidence: refs }];
        }),
      };
    } catch (error) {
      return { available: false, reason: `The table exists but could not be read (${error instanceof Error ? error.message.slice(0, 120) : "unknown error"}).`, rows: [] };
    }
  }

  async loadEvents(companyId: string): Promise<OptionalRows<DossierEventRow>> {
    if (!await this.tableExists("ci_events")) return { available: false, reason: null, rows: [] };
    try {
      const rows = await this.db.prepare(`
        SELECT e.id, e.event_date AS eventDate, e.date_precision AS datePrecision, e.event_type AS eventType, e.description
        FROM ci_events e WHERE e.company_id = ? AND e.state = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM ci_events n WHERE n.supersedes_id = e.id AND n.state = 'accepted')
        ORDER BY e.event_date DESC LIMIT 300
      `).bind(companyId).all<Row>();
      const evidence = await this.tableExists("ci_event_evidence")
        ? await this.evidenceRefs("ci_event_evidence", "event_id", rows.results.map((row) => String(row.id)))
        : new Map<string, DossierEvidenceRef[]>();
      return {
        available: true,
        reason: null,
        uncited: rows.results.filter((row) => !(evidence.get(String(row.id)) ?? []).length).map((row) => ({ id: String(row.id), eventDate: String(row.eventDate), description: String(row.description) })),
        rows: rows.results.flatMap((row): DossierEventRow[] => {
          const refs = evidence.get(String(row.id)) ?? [];
          // Manual events without a citation stay on the timeline; the dossier cites stored evidence only.
          if (!refs.length) return [];
          return [{
            id: String(row.id),
            eventDate: String(row.eventDate),
            datePrecision: text(row.datePrecision) === "month" ? "month" : "day",
            eventType: String(row.eventType),
            description: String(row.description),
            evidence: refs,
          }];
        }),
      };
    } catch (error) {
      return { available: false, reason: `The table exists but could not be read (${error instanceof Error ? error.message.slice(0, 120) : "unknown error"}).`, rows: [] };
    }
  }

  async loadInputs(company: CiCompany): Promise<DossierInputs> {
    const [knowledge, register, sources, evidenceRows, insightRows, signals, events] = await Promise.all([
      this.ci.listCompanyKnowledgeItems(company.id),
      this.loadRegister({ companyId: company.id, includeArchived: true }),
      this.ci.listSources(company.id, { includeArchived: true }),
      this.db.prepare(`
        SELECT e.id, e.title, e.original_url AS originalUrl, e.canonical_url AS canonicalUrl,
          e.published_at AS publishedAt, e.retrieved_at AS retrievedAt, e.normalized_hash AS normalizedHash,
          e.is_official_source AS isOfficialSource, e.source_id AS sourceId,
          substr(e.normalized_content, 1, 400) AS lead,
          (SELECT m.source_class FROM ci_scan_manifest m WHERE m.evidence_id = e.id ORDER BY m.created_at DESC LIMIT 1) AS manifestClass
        FROM ci_evidence e
        WHERE e.company_id = ? AND e.duplicate_of_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = e.id)
        ORDER BY COALESCE(e.published_at, e.retrieved_at) DESC LIMIT 400
      `).bind(company.id).all<Row>(),
      this.db.prepare(`
        SELECT i.id, i.title, i.summary, i.final_score AS finalScore, i.version, i.generated_at AS generatedAt
        FROM ci_insights i
        JOIN ci_analyses a ON a.id = i.analysis_id
        WHERE i.company_id = ? AND i.status = 'active' AND i.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM ci_evidence_archive ar WHERE ar.evidence_id = a.evidence_id)
        ORDER BY i.final_score DESC, i.generated_at DESC LIMIT 50
      `).bind(company.id).all<Row>(),
      this.loadSignals(company.id),
      this.loadEvents(company.id),
    ]);
    const sourceMap = new Map(sources.map((source) => [source.id, source]));
    const evidence: DossierEvidenceRow[] = evidenceRows.results.map((row) => {
      const url = text(row.originalUrl) ?? text(row.canonicalUrl);
      const source = text(row.sourceId) ? sourceMap.get(String(row.sourceId)) : undefined;
      const isOfficialSource = Boolean(number(row.isOfficialSource));
      let sourceClass: CiSourceClass;
      let grade;
      if (source) {
        const effective = effectiveGrade(source);
        sourceClass = effective.sourceClass;
        grade = effective.grade;
      } else {
        sourceClass = isSourceClass(row.manifestClass) ? row.manifestClass : safeClass(url);
        grade = defaultGrade(sourceClass, { isOfficialSource });
      }
      return {
        id: String(row.id),
        title: String(row.title),
        url,
        publishedAt: text(row.publishedAt),
        retrievedAt: String(row.retrievedAt),
        normalizedHash: String(row.normalizedHash),
        isOfficialSource,
        sourceId: text(row.sourceId),
        sourceClass,
        grade,
        excerpt: leadExcerpt(String(row.lead ?? "")),
      };
    });
    const insightEvidence = await this.evidenceRefs("ci_insight_evidence", "insight_id", insightRows.results.map((row) => String(row.id)));
    const insights: DossierInsightRow[] = insightRows.results.flatMap((row) => {
      const refs = insightEvidence.get(String(row.id)) ?? [];
      if (!refs.length) return [];
      return [{
        id: String(row.id),
        title: String(row.title),
        summary: String(row.summary),
        finalScore: number(row.finalScore),
        version: number(row.version, 1),
        generatedAt: String(row.generatedAt),
        evidence: refs,
      }];
    });
    const archived = new Set(
      (await this.db.prepare("SELECT ar.evidence_id AS id FROM ci_evidence_archive ar JOIN ci_evidence e ON e.id = ar.evidence_id WHERE e.company_id = ?").bind(company.id).all<Row>())
        .results.map((row) => String(row.id)),
    );
    const excludedProducts = await excludedProductKeys(this.db, company.id);
    const dossierCompany: DossierCompany = {
      id: company.id,
      name: company.name,
      category: company.category,
      status: company.status,
      websiteUrl: company.websiteUrl,
      organisationType: company.organisationType ?? null,
      notes: company.notes,
      legalEntities: company.legalEntities,
      productUrls: company.productUrls.filter((url) => !isExcludedUrl(excludedProducts, url)),
      socialUrls: company.socialUrls,
      isSelf: company.isSelf,
    };
    return {
      company: dossierCompany,
      knowledge: knowledge.filter((item) => item.relevance !== "noise").flatMap((item) => {
        const sourcesLive = item.sources.filter((source) => !archived.has(source.evidenceId));
        if (!sourcesLive.length) return [];
        return [{
          id: item.id,
          topic: item.topic as CiTaxonomySlug,
          statement: item.statement,
          confidence: item.confidence,
          sources: sourcesLive.map((source) => ({ evidenceId: source.evidenceId, excerpt: source.excerpt, sourceUrl: source.sourceUrl })),
        }];
      }),
      evidence,
      insights,
      signals,
      events,
      register,
    };
  }

  // ---- Versions ---------------------------------------------------------------

  async nextVersion(companyId: string) {
    const row = await this.db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS version FROM ci_dossiers WHERE company_id = ?").bind(companyId).first<Row>();
    return number(row?.version, 1);
  }

  /**
   * Keeps only citation rows whose excerpt is an exact substring of the stored
   * normalized evidence text (the same rule as analysis validation).
   */
  async validateEvidenceExcerpts<T extends { evidenceId: string; excerpt: string }>(rows: T[]) {
    const ids = [...new Set(rows.map((row) => row.evidenceId))];
    const content = new Map<string, string>();
    for (const part of chunks(ids)) {
      const result = await this.db.prepare(`SELECT id, normalized_content AS content FROM ci_evidence WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all<Row>();
      for (const row of result.results) content.set(String(row.id), normalizeEvidenceText(String(row.content ?? "")).toLowerCase());
    }
    const valid: T[] = [];
    const rejected: T[] = [];
    for (const row of rows) {
      const haystack = content.get(row.evidenceId);
      const needle = normalizeEvidenceText(row.excerpt).toLowerCase();
      (haystack && needle && haystack.includes(needle) ? valid : rejected).push(row);
    }
    return { valid, rejected };
  }

  async insertDossier(input: DossierInsert) {
    const statements: D1PreparedStatement[] = [
      this.db.prepare("UPDATE ci_dossiers SET status = 'superseded' WHERE company_id = ? AND status = 'active'").bind(input.companyId),
      this.db.prepare(`
        INSERT INTO ci_dossiers (id, company_id, version, status, title, markdown, composition_mode, composed_at,
          operation_id, inputs_json, no_material_change, supersedes_id, company_status, prose_report_json,
          provider_id, model_id, policy_version)
        VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        input.id, input.companyId, input.version, input.title, input.markdown, input.compositionMode, input.composedAt,
        input.operationId, JSON.stringify(input.inputs), input.noMaterialChange ? 1 : 0, input.supersedesId,
        input.companyStatus, JSON.stringify(input.proseReport), input.providerId, input.modelId, input.policyVersion,
      ),
      ...input.sections.map((section) => this.db.prepare(`
        INSERT INTO ci_dossier_sections (dossier_id, section_key, position, title, audience_tags_json, readiness,
          gaps_json, newest_evidence_at, window_days, stale, prose_mode, body_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        input.id, section.key, section.position, section.title, JSON.stringify(section.audience), section.readiness,
        JSON.stringify(section.gaps), section.newestEvidenceAt, section.windowDays, section.stale ? 1 : 0, section.proseMode,
        JSON.stringify({ question: section.question, note: section.note, counts: section.counts, items: section.items, prose: section.prose, citations: section.citations }),
      )),
      ...input.evidence.map((row) => this.db.prepare(`
        INSERT OR IGNORE INTO ci_dossier_evidence (dossier_id, evidence_id, section_key, excerpt) VALUES (?, ?, ?, ?)
      `).bind(input.id, row.evidenceId, row.sectionKey, row.excerpt)),
    ];
    await this.db.batch(statements);
  }

  async latestBrief(companyId: string) {
    const row = await this.db.prepare(`
      SELECT id, version, generated_at AS generatedAt FROM ci_briefs
      WHERE company_id = ? AND status = 'active' AND archived_at IS NULL
      ORDER BY version DESC LIMIT 1
    `).bind(companyId).first<Row>();
    return row ? { id: String(row.id), version: number(row.version, 1), generatedAt: String(row.generatedAt) } : null;
  }

  async latest(companyId: string) {
    const row = await this.db.prepare("SELECT version FROM ci_dossiers WHERE company_id = ? ORDER BY version DESC LIMIT 1").bind(companyId).first<Row>();
    return row ? this.getDossier(companyId, number(row.version)) : null;
  }

  async listDossiers(companyId: string): Promise<DossierSummary[]> {
    const result = await this.db.prepare(`${summarySelect} WHERE d.company_id = ? ORDER BY d.version DESC`).bind(companyId).all<Row>();
    return result.results.map(mapSummary);
  }

  /** Latest version per company (Context → Dossiers). */
  async listLatestDossiers(options: { includeArchived?: boolean } = {}): Promise<DossierSummary[]> {
    const result = await this.db.prepare(`${summarySelect}
      WHERE d.version = (SELECT MAX(x.version) FROM ci_dossiers x WHERE x.company_id = d.company_id)
      ${options.includeArchived ? "" : "AND c.status = 'active'"}
      ORDER BY c.is_self DESC, c.name`).all<Row>();
    return result.results.map(mapSummary);
  }

  async getDossier(companyId: string, version: number): Promise<StoredDossier | null> {
    const row = await this.db.prepare(`
      SELECT d.*, c.name AS companyName, c.status AS liveCompanyStatus,
        (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id) AS sectionCount,
        (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id AND s.readiness = 'ready') AS readyCount,
        (SELECT COUNT(*) FROM ci_dossier_sections s WHERE s.dossier_id = d.id AND s.stale = 1) AS staleCount
      FROM ci_dossiers d JOIN ci_companies c ON c.id = d.company_id
      WHERE d.company_id = ? AND d.version = ? LIMIT 1
    `).bind(companyId, version).first<Row>();
    if (!row) return null;
    const [sections, evidence] = await Promise.all([
      this.db.prepare("SELECT * FROM ci_dossier_sections WHERE dossier_id = ? ORDER BY position").bind(String(row.id)).all<Row>(),
      this.db.prepare("SELECT evidence_id AS evidenceId, section_key AS sectionKey, excerpt FROM ci_dossier_evidence WHERE dossier_id = ? ORDER BY section_key, evidence_id").bind(String(row.id)).all<Row>(),
    ]);
    const mapped = sections.results.map((section): StoredDossierSection => {
      const body = json<{ question?: string | null; note?: string | null; counts?: Record<string, number>; items?: DossierItem[]; prose?: DossierProseGroup[]; citations?: StoredDossierSection["citations"] }>(section.body_json, {});
      return {
        key: String(section.section_key) as DossierSectionKey,
        title: String(section.title),
        position: number(section.position),
        question: body.question ?? null,
        audience: json<DossierAudience[]>(section.audience_tags_json, []),
        windowDays: number(section.window_days, 365),
        readiness: text(section.readiness) === "ready" ? "ready" : "insufficient",
        gaps: json<string[]>(section.gaps_json, []),
        counts: body.counts ?? {},
        newestEvidenceAt: text(section.newest_evidence_at),
        stale: Boolean(number(section.stale)),
        proseMode: (text(section.prose_mode) ?? "deterministic") as ComposedDossierSection["proseMode"],
        note: body.note ?? null,
        items: body.items ?? [],
        prose: body.prose ?? [],
        citations: body.citations ?? {},
      };
    });
    const gapCount = mapped.find((section) => section.key === "open_gaps")?.gaps.length ?? 0;
    return {
      id: String(row.id),
      companyId: String(row.company_id),
      companyName: String(row.companyName),
      // The live status wins: an archived company's dossier is labelled archived even if composed while active.
      companyStatus: (text(row.liveCompanyStatus) ?? text(row.company_status) ?? "active") as StoredDossier["companyStatus"],
      version: number(row.version, 1),
      status: (text(row.status) ?? "active") as StoredDossier["status"],
      title: String(row.title),
      compositionMode: (text(row.composition_mode) ?? "deterministic") as StoredDossier["compositionMode"],
      composedAt: String(row.composed_at),
      noMaterialChange: Boolean(number(row.no_material_change)),
      sectionCount: number(row.sectionCount),
      readyCount: number(row.readyCount),
      staleCount: number(row.staleCount),
      gapCount,
      markdown: String(row.markdown),
      operationId: text(row.operation_id),
      inputs: json<Record<string, unknown>>(row.inputs_json, {}),
      proseReport: json<Record<string, unknown>>(row.prose_report_json, {}),
      providerId: text(row.provider_id),
      modelId: text(row.model_id),
      policyVersion: text(row.policy_version),
      sections: mapped,
      evidence: evidence.results.map((item) => ({ evidenceId: String(item.evidenceId), sectionKey: String(item.sectionKey), excerpt: String(item.excerpt) })),
    };
  }
}
