import { currentWorkspace, workspaceDb } from "./workspace/server";
import { and, desc, eq, gte, isNull, lte, or } from "drizzle-orm";
import { getDb } from "../db";
import {
  budgets,
  exchangeRates,
  models,
  projects,
  providers,
  rateVersions,
  usageEvents,
} from "../db/schema";
import type {
  Budget,
  EventStatus,
  ExchangeRate,
  Issue,
  RateDefinition,
  Subscription,
  UsageEvent,
} from "./types";
import { getCostLabTelemetryStatus } from "./cost-lab-telemetry-status";
import { sourceTypeFromStoredCosts } from "./cost-source";
import {
  taskDisplayLabel,
  workflowActionLabel,
  workflowDisplayLabel,
} from "./cost-lab-workflow-label";
import { measureDbQuery } from "./monitoring";
import type { CostPeriod } from "./cost-periods";
import type { SpendTotalRow } from "./cost-lab-metrics";

type Row = Record<string, unknown>;

const MICROS = 1_000_000;

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function money(value: unknown) {
  return value == null ? null : number(value) / MICROS;
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function jsonStrings(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(jsonObject(value))
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function jsonArray(value: unknown): unknown[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function providerLogoUrl(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return new URL("/favicon.ico", url.origin).toString();
  } catch {
    return null;
  }
}

function mapUsageEvent(row: Row): UsageEvent {
  const calculationStatus = String(row.calculationStatus);
  const estimatedCostUsd = money(row.estimatedCostUsdMicros);
  const estimatedCostSek = money(row.estimatedCostSekMicros);
  const warnings: string[] = [];
  if (calculationStatus === "unresolved") warnings.push("No matching active rate definition");
  if (estimatedCostUsd != null && estimatedCostSek == null) {
    warnings.push("No USD/SEK exchange rate was effective for this event");
  }
  return {
    id: String(row.id),
    externalEventId: String(row.externalEventId),
    timestamp: String(row.timestamp),
    receivedAt: String(row.receivedAt),
    project: String(row.project),
    projectName: String(row.projectName),
    module: String(row.module),
    workflow: String(row.workflow),
    workflowLabel: workflowDisplayLabel(
      String(row.workflow),
      row.workflowCompanyName == null ? null : String(row.workflowCompanyName),
    ),
    task: String(row.task),
    provider: String(row.provider),
    providerName: String(row.providerName),
    providerLogoUrl: providerLogoUrl(row.providerWebsiteUrl),
    model: String(row.model),
    environment: String(row.environment),
    inputTokens: number(row.inputTokens),
    cachedInputTokens: number(row.cachedInputTokens),
    outputTokens: number(row.outputTokens),
    reasoningTokens: number(row.reasoningTokens),
    toolCalls: number(row.toolCalls),
    pageCount: number(row.pageCount),
    searchCount: number(row.searchCount),
    creditCount: number(row.creditCount),
    browserMinutes: number(row.browserMinutes),
    latencyMs: row.latencyMs == null ? null : number(row.latencyMs),
    retryCount: number(row.retryCount),
    status: String(row.status) as EventStatus,
    requestId: row.requestId == null ? null : String(row.requestId),
    traceId: row.traceId == null ? null : String(row.traceId),
    promptVersion: row.promptVersion == null ? null : String(row.promptVersion),
    estimatedCostUsd,
    estimatedCostSek,
    confirmedCostUsd: money(row.confirmedCostUsdMicros),
    providerReportedCostUsd: money(row.providerReportedCostUsdMicros),
    calculationStatus: calculationStatus as UsageEvent["calculationStatus"],
    sourceType: sourceTypeFromStoredCosts(row),
    rateVersionId: row.rateVersionId == null ? null : String(row.rateVersionId),
    rateLabel: row.rateLabel == null ? null : String(row.rateLabel),
    rateEffectiveDate: row.rateEffectiveDate == null ? null : String(row.rateEffectiveDate),
    rateSource: row.rateSource == null ? null : String(row.rateSource),
    errorMessage: row.errorMessage == null ? null : String(row.errorMessage),
    duplicated: false,
    warnings,
    metadata: jsonStrings(row.metadataJson),
    rawUsage: jsonObject(row.rawUsageJson),
  };
}

function mapRate(row: Row): RateDefinition {
  return {
    id: String(row.id),
    provider: String(row.provider),
    providerName: String(row.providerName),
    providerStatus: row.providerStatus == null ? undefined : String(row.providerStatus),
    providerLogoUrl: providerLogoUrl(row.providerWebsiteUrl),
    model: row.model == null ? "" : String(row.model),
    name: String(row.name),
    billingUnit: String(row.billingUnit),
    inputRate: money(row.inputRateMicros) ?? 0,
    cachedInputRate: money(row.cachedInputRateMicros) ?? 0,
    outputRate: money(row.outputRateMicros) ?? 0,
    reasoningRate: money(row.reasoningRateMicros) ?? 0,
    unitRate: money(row.unitRateMicros) ?? 0,
    currency: String(row.currency) as RateDefinition["currency"],
    effectiveFrom: String(row.effectiveFrom),
    effectiveTo: row.effectiveTo == null ? null : String(row.effectiveTo),
    sourceUrl: row.sourceUrl == null ? "" : String(row.sourceUrl),
    sourceNote: row.sourceNote == null ? "" : String(row.sourceNote),
    sourceType: String(row.sourceType) as RateDefinition["sourceType"],
    lastVerifiedAt: String(row.lastVerifiedAt),
    status: String(row.status) as RateDefinition["status"],
  };
}

export async function getUsageEvents(reportingPeriod?: CostPeriod): Promise<UsageEvent[]> {
  const periodFilter = reportingPeriod ? "WHERE u.timestamp >= ? AND u.timestamp < ?" : "";
  const statement = workspaceDb().prepare(`
    SELECT u.id, u.external_event_id AS externalEventId, u.timestamp,
      u.received_at AS receivedAt, p.slug AS project, p.name AS projectName,
      u.module, u.workflow, u.task, pr.slug AS provider, pr.name AS providerName,
      pr.website_url AS providerWebsiteUrl,
      u.model_name AS model, u.environment, u.input_tokens AS inputTokens,
      u.cached_input_tokens AS cachedInputTokens, u.output_tokens AS outputTokens,
      u.reasoning_tokens AS reasoningTokens, u.tool_calls AS toolCalls,
      u.page_count AS pageCount, u.search_count AS searchCount,
      u.credit_count AS creditCount,
      u.browser_minutes AS browserMinutes, u.latency_ms AS latencyMs,
      u.retry_count AS retryCount, u.status, u.request_id AS requestId,
      u.trace_id AS traceId, u.prompt_version AS promptVersion,
      u.estimated_cost_usd_micros AS estimatedCostUsdMicros,
      u.estimated_cost_sek_micros AS estimatedCostSekMicros,
      u.confirmed_cost_usd_micros AS confirmedCostUsdMicros,
      u.provider_reported_cost_usd_micros AS providerReportedCostUsdMicros,
      u.calculation_status AS calculationStatus,
      u.rate_version_id AS rateVersionId, u.error_message AS errorMessage,
      u.metadata_json AS metadataJson, u.raw_usage_json AS rawUsageJson,
      r.product_name AS rateLabel, r.effective_from AS rateEffectiveDate,
      r.source_note AS rateSource,
      COALESCE(scan_company.name, evidence_company.name, proposal_company.name) AS workflowCompanyName
    FROM usage_events u
    JOIN projects p ON p.id = u.project_id
    JOIN providers pr ON pr.id = u.provider_id
    LEFT JOIN rate_versions r ON r.id = u.rate_version_id
    ${workflowContextJoins()}
    ${periodFilter}
    ORDER BY u.timestamp DESC
  `);
  const result = await (reportingPeriod
    ? statement.bind(reportingPeriod.start.toISOString(), reportingPeriod.endExclusive.toISOString())
    : statement).all<Row>();
  return result.results.map(mapUsageEvent);
}

export type UsageEventPageOptions = {
  page: number;
  pageSize: 20 | 40 | 60 | 100;
  search?: string;
  provider?: string;
  status?: EventStatus;
  source?: "estimated" | "provider-reported" | "confirmed";
};

/** Server-paginated usage rows and period-scoped filter facets. */
export async function getUsageEventsPage(reportingPeriod: CostPeriod, options: UsageEventPageOptions) {
  const conditions = ["u.timestamp >= ?", "u.timestamp < ?"];
  const bindings: Array<string | number> = [reportingPeriod.start.toISOString(), reportingPeriod.endExclusive.toISOString()];
  if (options.search) {
    conditions.push("LOWER(u.workflow || ' ' || u.task || ' ' || u.model_name || ' ' || COALESCE(u.trace_id, '')) LIKE ?");
    bindings.push(`%${options.search.toLowerCase()}%`);
  }
  if (options.provider) {
    conditions.push("pr.slug = ?");
    bindings.push(options.provider);
  }
  if (options.status) {
    conditions.push("u.status = ?");
    bindings.push(options.status);
  }
  if (options.source) {
    const sourceExpression = "CASE WHEN u.confirmed_cost_usd_micros IS NOT NULL THEN 'confirmed' WHEN u.provider_reported_cost_usd_micros IS NOT NULL THEN 'provider-reported' ELSE 'estimated' END";
    conditions.push(`${sourceExpression} = ?`);
    bindings.push(options.source);
  }
  const where = conditions.join(" AND ");
  const offset = (options.page - 1) * options.pageSize;
  const [rows, countRow, providerRows] = await Promise.all([
    workspaceDb().prepare(`
      SELECT u.id, u.external_event_id AS externalEventId, u.timestamp,
        u.received_at AS receivedAt, p.slug AS project, p.name AS projectName,
        u.module, u.workflow, u.task, pr.slug AS provider, pr.name AS providerName,
        pr.website_url AS providerWebsiteUrl,
        u.model_name AS model, u.environment, u.input_tokens AS inputTokens,
        u.cached_input_tokens AS cachedInputTokens, u.output_tokens AS outputTokens,
        u.reasoning_tokens AS reasoningTokens, u.tool_calls AS toolCalls,
        u.page_count AS pageCount, u.search_count AS searchCount,
        u.credit_count AS creditCount, u.browser_minutes AS browserMinutes,
        u.latency_ms AS latencyMs, u.retry_count AS retryCount, u.status,
        u.request_id AS requestId, u.trace_id AS traceId, u.prompt_version AS promptVersion,
        u.estimated_cost_usd_micros AS estimatedCostUsdMicros,
        u.estimated_cost_sek_micros AS estimatedCostSekMicros,
        u.confirmed_cost_usd_micros AS confirmedCostUsdMicros,
        u.provider_reported_cost_usd_micros AS providerReportedCostUsdMicros,
        u.calculation_status AS calculationStatus, u.rate_version_id AS rateVersionId,
        u.error_message AS errorMessage, u.metadata_json AS metadataJson,
        u.raw_usage_json AS rawUsageJson, r.product_name AS rateLabel,
        r.effective_from AS rateEffectiveDate, r.source_note AS rateSource,
        COALESCE(scan_company.name, evidence_company.name, proposal_company.name) AS workflowCompanyName
      FROM usage_events u
      JOIN projects p ON p.id = u.project_id
      JOIN providers pr ON pr.id = u.provider_id
      LEFT JOIN rate_versions r ON r.id = u.rate_version_id
      ${workflowContextJoins()}
      WHERE ${where}
      ORDER BY u.timestamp DESC LIMIT ? OFFSET ?
    `).bind(...bindings, options.pageSize, offset).all<Row>(),
    workspaceDb().prepare(`
      SELECT COUNT(*) AS total
      FROM usage_events u JOIN providers pr ON pr.id = u.provider_id
      WHERE ${where}
    `).bind(...bindings).first<Row>(),
    workspaceDb().prepare(`
      SELECT DISTINCT pr.slug, pr.name
      FROM usage_events u JOIN providers pr ON pr.id = u.provider_id
      WHERE u.timestamp >= ? AND u.timestamp < ?
      ORDER BY pr.name
    `).bind(reportingPeriod.start.toISOString(), reportingPeriod.endExclusive.toISOString()).all<Row>(),
  ]);
  return {
    events: rows.results.map(mapUsageEvent),
    total: number(countRow?.total),
    providers: providerRows.results.map((row) => ({ value: String(row.slug), label: String(row.name) })),
  };
}

export async function getRates(reportingPeriod?: CostPeriod): Promise<RateDefinition[]> {
  const periodFilter = reportingPeriod
    ? "WHERE r.effective_from < ? AND (r.effective_to IS NULL OR r.effective_to >= ?)"
    : "";
  const statement = workspaceDb().prepare(`
    SELECT r.id, p.slug AS provider, p.name AS providerName,
      p.status AS providerStatus, p.website_url AS providerWebsiteUrl,
      m.provider_model_id AS model, r.product_name AS name,
      r.billing_unit AS billingUnit, r.currency,
      r.input_rate_micros AS inputRateMicros,
      r.cached_input_rate_micros AS cachedInputRateMicros,
      r.output_rate_micros AS outputRateMicros,
      r.reasoning_rate_micros AS reasoningRateMicros,
      r.unit_rate_micros AS unitRateMicros,
      r.effective_from AS effectiveFrom, r.effective_to AS effectiveTo,
      r.source_url AS sourceUrl, r.source_note AS sourceNote,
      r.source_type AS sourceType, r.last_verified_at AS lastVerifiedAt,
      r.status
    FROM rate_versions r
    JOIN providers p ON p.id = r.provider_id
    LEFT JOIN models m ON m.id = r.model_id
    ${periodFilter}
    ORDER BY p.name, r.product_name, r.effective_from DESC
  `);
  const result = await (reportingPeriod
    ? statement.bind(reportingPeriod.endExclusive.toISOString().slice(0, 10), reportingPeriod.startInput)
    : statement).all<Row>();
  return result.results.map(mapRate);
}

export type ProviderRateSummary = {
  slug: string;
  name: string;
  status: string;
  logoUrl: string | null;
  activeRateCount: number;
  effectiveRateCount: number;
};

export async function getProviderRateSummaries(
  reportingPeriod: CostPeriod,
): Promise<ProviderRateSummary[]> {
  const result = await workspaceDb().prepare(`
    SELECT p.slug, p.name, p.status, p.website_url AS websiteUrl,
      SUM(CASE WHEN r.status = 'active'
        AND r.effective_from < ?
        AND (r.effective_to IS NULL OR r.effective_to >= ?)
        THEN 1 ELSE 0 END) AS activeRateCount,
      SUM(CASE WHEN r.effective_from < ?
        AND (r.effective_to IS NULL OR r.effective_to >= ?)
        THEN 1 ELSE 0 END) AS effectiveRateCount
    FROM providers p
    LEFT JOIN rate_versions r ON r.provider_id = p.id
    GROUP BY p.id, p.slug, p.name, p.status, p.website_url
    ORDER BY p.name
  `).bind(
    reportingPeriod.endExclusive.toISOString().slice(0, 10),
    reportingPeriod.startInput,
    reportingPeriod.endExclusive.toISOString().slice(0, 10),
    reportingPeriod.startInput,
  ).all<Row>();
  return result.results.map((row) => ({
    slug: String(row.slug),
    name: String(row.name),
    status: String(row.status),
    logoUrl: providerLogoUrl(row.websiteUrl),
    activeRateCount: number(row.activeRateCount),
    effectiveRateCount: number(row.effectiveRateCount),
  }));
}

export async function getIssues(reportingPeriod?: CostPeriod): Promise<Issue[]> {
  const periodFilter = reportingPeriod
    ? "WHERE i.status <> 'ignored' AND i.detected_at >= ? AND i.detected_at < ?"
    : "WHERE i.status <> 'ignored'";
  const statement = workspaceDb().prepare(`
    WITH ranked_issues AS (
      SELECT i.*,
        ROW_NUMBER() OVER (
          PARTITION BY COALESCE(i.fingerprint, i.id)
          ORDER BY CASE i.status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
            i.detected_at DESC, i.id DESC
        ) AS issueRank
      FROM issues i
      ${periodFilter}
    )
    SELECT i.id, i.severity, i.type, i.title, i.description,
      COALESCE(p.name, 'Not provider-specific') AS provider,
      COALESCE(i.workflow, 'Not workflow-specific') AS workflow,
      u.id AS eventId, u.timestamp AS eventTimestamp, u.model_name AS model,
      i.detected_at AS detectedAt, i.status,
      i.occurrence_count AS occurrenceCount,
      i.suggested_action AS suggestedAction,
      i.technical_details_json AS technicalDetails,
      (
        SELECT json_group_array(json_object(
          'id', linked.id,
          'timestamp', linked.timestamp,
          'model', linked.model_name
        ))
        FROM (
          SELECT linked_event.id, linked_event.timestamp, linked_event.model_name
          FROM issue_usage_events issue_link
          JOIN usage_events linked_event ON linked_event.id = issue_link.usage_event_id
          WHERE issue_link.issue_id = i.id
          ORDER BY issue_link.linked_at DESC
          LIMIT 5
        ) linked
      ) AS linkedEventsJson
    FROM ranked_issues i
    LEFT JOIN providers p ON p.id = i.provider_id
    LEFT JOIN usage_events u ON u.id = i.usage_event_id
    WHERE i.issueRank = 1
    ORDER BY i.detected_at DESC
  `);
  const result = await (reportingPeriod
    ? statement.bind(reportingPeriod.start.toISOString(), reportingPeriod.endExclusive.toISOString())
    : statement).all<Row>();
  return result.results.map((row) => ({
    id: String(row.id),
    severity: String(row.severity) as Issue["severity"],
    type: String(row.type),
    title: String(row.title),
    description: String(row.description),
    provider: String(row.provider),
    workflow: String(row.workflow),
    eventId: row.eventId == null ? null : String(row.eventId),
    eventTimestamp: row.eventTimestamp == null ? null : String(row.eventTimestamp),
    model: row.model == null ? null : String(row.model),
    detectedAt: String(row.detectedAt),
    occurrenceCount: number(row.occurrenceCount, 1),
    linkedEvents: jsonArray(row.linkedEventsJson).flatMap((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const linked = value as Record<string, unknown>;
      if (linked.id == null || linked.timestamp == null || linked.model == null) return [];
      return [{
        id: String(linked.id),
        timestamp: String(linked.timestamp),
        model: String(linked.model),
      }];
    }),
    status: String(row.status) as Issue["status"],
    suggestedAction: String(row.suggestedAction),
    technicalDetails: JSON.stringify(jsonObject(row.technicalDetails), null, 2),
  }));
}

export async function getSubscriptions(reportingPeriod?: CostPeriod): Promise<Subscription[]> {
  const periodFilter = reportingPeriod ? "WHERE s.start_date < ?" : "";
  const statement = workspaceDb().prepare(`
    SELECT s.id, s.name, p.name AS provider, p.website_url AS providerWebsiteUrl,
      s.purpose, s.category,
      s.amount_micros AS amountMicros, s.currency, s.start_date AS startDate,
      s.billing_frequency AS billingFrequency, s.renewal_date AS renewalDate,
      s.status, s.environment, s.cost_classification AS classification
    FROM subscriptions s
    LEFT JOIN providers p ON p.id = s.provider_id
    ${periodFilter}
    ORDER BY s.name
  `);
  const result = await (reportingPeriod
    ? statement.bind(reportingPeriod.endExclusive.toISOString().slice(0, 10))
    : statement).all<Row>();
  return result.results.map((row) => {
    const amount = money(row.amountMicros) ?? 0;
    const frequency = String(row.billingFrequency);
    const monthlyFactor: Record<string, number> = {
      monthly: 1,
      quarterly: 1 / 3,
      annual: 1 / 12,
      yearly: 1 / 12,
      weekly: 52 / 12,
    };
    return {
      id: String(row.id),
      name: String(row.name),
      provider: row.provider == null ? null : String(row.provider),
      providerLogoUrl: providerLogoUrl(row.providerWebsiteUrl),
      purpose: String(row.purpose),
      category: String(row.category),
      monthlyCost: amount * (monthlyFactor[frequency] ?? 1),
      currency: String(row.currency),
      billingFrequency: frequency,
      startDate: String(row.startDate),
      renewalDate: row.renewalDate == null ? null : String(row.renewalDate),
      status: String(row.status),
      environment: String(row.environment),
      classification: String(row.classification),
    };
  });
}

export async function getBudget(now = new Date()): Promise<Budget | null> {
  const date = now.toISOString().slice(0, 10);
  const [row] = await measureDbQuery("cost_lab.budget.active", () => getDb()
    .select({
      amountMicros: budgets.amountMicros,
      currency: budgets.currency,
      thresholds: budgets.warningThresholdsJson,
      activeFrom: budgets.activeFrom,
      activeTo: budgets.activeTo,
    })
    .from(budgets)
    .innerJoin(projects, eq(projects.id, budgets.projectId))
    .where(and(
      eq(projects.slug, "pmm-os"),
      lte(budgets.activeFrom, date),
      or(isNull(budgets.activeTo), gte(budgets.activeTo, date)),
    ))
    .orderBy(desc(budgets.activeFrom))
    .limit(1));
  if (!row) return null;
  let thresholds: number[] = [];
  try {
    const parsed = JSON.parse(String(row.thresholds));
    if (Array.isArray(parsed)) thresholds = parsed.filter((value) => typeof value === "number");
  } catch {
    thresholds = [];
  }
  return {
    amount: money(row.amountMicros) ?? 0,
    currency: String(row.currency),
    thresholds,
    activeFrom: String(row.activeFrom),
    activeTo: row.activeTo == null ? null : String(row.activeTo),
  };
}

export async function getExchangeRate(now = new Date()): Promise<ExchangeRate | null> {
  const date = now.toISOString().slice(0, 10);
  const [row] = await measureDbQuery("cost_lab.exchange_rate.latest", () => getDb()
    .select({
      rateMillionths: exchangeRates.rateMillionths,
      effectiveDate: exchangeRates.effectiveDate,
      source: exchangeRates.source,
      importedAt: exchangeRates.importedAt,
    })
    .from(exchangeRates)
    .where(and(
      eq(exchangeRates.baseCurrency, "USD"),
      eq(exchangeRates.quoteCurrency, "SEK"),
      lte(exchangeRates.effectiveDate, date),
    ))
    .orderBy(desc(exchangeRates.effectiveDate))
    .limit(1));
  return row ? {
    rate: number(row.rateMillionths) / MICROS,
    effectiveDate: String(row.effectiveDate),
    source: String(row.source),
    importedAt: String(row.importedAt),
  } : null;
}

type DetailOptions = {
  events?: boolean;
  rates?: boolean;
  issues?: boolean;
  subscriptions?: boolean;
  budget?: boolean;
  exchangeRate?: boolean;
  telemetry?: boolean;
  reportingPeriod?: CostPeriod;
};

type Breakdown = {
  id?: string;
  label: string;
  detail?: string;
  value: number;
};

type WorkflowBreakdownRow = Row & {
  workflow?: unknown;
  companyName?: unknown;
  operationAt?: unknown;
  eventCount?: unknown;
};

function workflowDate(value: unknown) {
  if (value == null) return null;
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date) + " UTC";
}

function mapWorkflowBreakdown(row: WorkflowBreakdownRow, countLabel: "usage event" | "successful event"): Breakdown {
  const workflow = String(row.workflow ?? row.label ?? "Unknown workflow");
  const companyName = row.companyName == null ? null : String(row.companyName);
  const action = workflowActionLabel(workflow);
  const date = workflowDate(row.operationAt ?? row.firstUsageAt);
  const count = number(row.eventCount);
  const context = [
    companyName ? action : workflow === "public-source-collection" ? "Rendered webpage retrieval" : "Company not linked",
    date ? `${row.operationAt ? "Record time" : "First usage in period"} ${date}` : "Time unavailable",
    count ? `${count} ${countLabel}${count === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");
  return {
    id: workflow,
    label: companyName ? `${companyName} · ${action}` : workflow === "public-source-collection" ? "Public sources" : action,
    detail: context,
    value: money(row.valueMicros) ?? 0,
  };
}

/**
 * Links a usage row to the record its workflow names. Each join compares the record's primary key
 * with the id cut out of `u.workflow`, so SQLite looks the record up by key. The earlier form
 * (`u.workflow = 'prefix-' || scan.id`) cannot use an index and scanned the whole table for every
 * usage row, which cost millions of rows read per dashboard view.
 */
function workflowId(prefix: string) {
  return `CASE WHEN u.workflow GLOB '${prefix}*' THEN substr(u.workflow, length('${prefix}') + 1) END`;
}

function workflowContextJoins() {
  return `
    LEFT JOIN ci_company_profile_scan_runs scan
      ON scan.id = ${workflowId("ci-company-profile-")}
    LEFT JOIN ci_companies scan_company ON scan_company.id = scan.company_id
    LEFT JOIN ci_evidence evidence
      ON evidence.id = ${workflowId("ci-evidence-")}
    LEFT JOIN ci_companies evidence_company ON evidence_company.id = evidence.company_id
    LEFT JOIN ci_profile_proposal_runs proposal
      ON proposal.id = ${workflowId("ci-evidence-profile-proposal-")}
    LEFT JOIN ci_companies proposal_company ON proposal_company.id = proposal.company_id
    LEFT JOIN ci_dossiers dossier ON dossier.id = ${workflowId("ci-dossier-")}
    LEFT JOIN ci_companies dossier_company ON dossier_company.id = dossier.company_id
    LEFT JOIN ci_operations workflow_operation ON workflow_operation.id = CASE
      WHEN u.workflow GLOB 'ci-signals-*' THEN substr(u.workflow, length('ci-signals-') + 1)
      WHEN u.workflow GLOB 'ci-event-extraction-*' THEN substr(u.workflow, length('ci-event-extraction-') + 1)
      WHEN u.workflow GLOB 'ci-trend-synthesis-*' THEN substr(u.workflow, length('ci-trend-synthesis-') + 1)
      WHEN u.workflow GLOB 'ci-positioning-*' THEN substr(u.workflow, length('ci-positioning-') + 1)
    END
    LEFT JOIN ci_companies operation_company ON operation_company.id = workflow_operation.company_id
  `;
}

async function getCostWorkflowBreakdown(
  name: string,
  start: string,
  end: string,
  successfulOnly: boolean,
  limit = 10,
) {
  const successFilter = successfulOnly ? "AND u.status = 'success'" : "";
  const valueExpression = successfulOnly
    ? "SUM(u.estimated_cost_usd_micros) * 1.0 / COUNT(*)"
    : "SUM(u.estimated_cost_usd_micros)";
  const result = await measureDbQuery(`cost_lab.costs.${name}`, () => workspaceDb().prepare(`
    SELECT u.workflow,
      ${valueExpression} AS valueMicros,
      COUNT(*) AS eventCount,
      COALESCE(scan_company.name, evidence_company.name, proposal_company.name, dossier_company.name, operation_company.name) AS companyName,
      COALESCE(scan.started_at, evidence.retrieved_at, proposal.created_at, dossier.composed_at, workflow_operation.started_at, workflow_operation.created_at) AS operationAt,
      MIN(u.timestamp) AS firstUsageAt
    FROM usage_events u
    ${workflowContextJoins()}
    WHERE u.timestamp >= ? AND u.timestamp < ?
      ${successFilter}
      AND u.estimated_cost_usd_micros IS NOT NULL
    GROUP BY u.workflow
    HAVING SUM(u.estimated_cost_usd_micros) > 0
    ORDER BY valueMicros DESC
    LIMIT ?
  `).bind(start, end, limit).all<WorkflowBreakdownRow>());
  return result.results.map((row) => mapWorkflowBreakdown(
    row,
    successfulOnly ? "successful event" : "usage event",
  ));
}

function periodBounds(now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + 86_400_000);
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    today: today.toISOString(),
    tomorrow: tomorrow.toISOString(),
  };
}

async function getBreakdown(
  name: string,
  labelExpression: string,
  joins: string,
  start: string,
  end: string,
  limit = 4,
) {
  const result = await measureDbQuery(`cost_lab.overview.${name}`, () => workspaceDb().prepare(`
    SELECT ${labelExpression} AS label,
      SUM(u.estimated_cost_usd_micros) AS valueMicros
    FROM usage_events u
    ${joins}
    WHERE u.timestamp >= ? AND u.timestamp < ?
      AND u.estimated_cost_usd_micros IS NOT NULL
    GROUP BY ${labelExpression}
    ORDER BY valueMicros DESC
    LIMIT ?
  `).bind(start, end, limit).all<Row>());
  return result.results.map((row) => ({
    label: String(row.label),
    value: money(row.valueMicros) ?? 0,
  }));
}

async function getTokenBreakdown(
  name: string,
  labelExpression: string,
  joins: string,
  start: string,
  end: string,
  limit = 4,
) {
  const result = await measureDbQuery(`cost_lab.overview.${name}`, () => workspaceDb().prepare(`
    SELECT ${labelExpression} AS label,
      SUM(u.input_tokens + u.cached_input_tokens + u.output_tokens + u.reasoning_tokens) AS value
    FROM usage_events u
    ${joins}
    WHERE u.timestamp >= ? AND u.timestamp < ?
    GROUP BY ${labelExpression}
    HAVING value > 0
    ORDER BY value DESC
    LIMIT ?
  `).bind(start, end, limit).all<Row>());
  return result.results.map((row) => ({
    label: String(row.label),
    value: number(row.value),
  }));
}

async function getTokenWorkflowBreakdown(start: string, end: string, limit = 4) {
  const result = await measureDbQuery("cost_lab.overview.workflow_tokens", () => workspaceDb().prepare(`
    SELECT u.workflow,
      SUM(u.input_tokens + u.cached_input_tokens + u.output_tokens + u.reasoning_tokens) AS value,
      COUNT(*) AS eventCount,
      COALESCE(scan_company.name, evidence_company.name, proposal_company.name) AS companyName,
      COALESCE(scan.started_at, evidence.retrieved_at, proposal.created_at) AS operationAt
    FROM usage_events u
    ${workflowContextJoins()}
    WHERE u.timestamp >= ? AND u.timestamp < ?
    GROUP BY u.workflow
    HAVING value > 0
    ORDER BY value DESC
    LIMIT ?
  `).bind(start, end, limit).all<WorkflowBreakdownRow>());
  return result.results.map((row) => {
    const workflow = String(row.workflow ?? "Unknown workflow");
    const companyName = row.companyName == null ? null : String(row.companyName);
    const date = workflowDate(row.operationAt);
    const count = number(row.eventCount);
    return {
      id: workflow,
      label: workflowDisplayLabel(workflow, companyName),
      detail: [
        date,
        count ? `${count} usage event${count === 1 ? "" : "s"}` : null,
      ].filter(Boolean).join(" · "),
      value: number(row.value),
    };
  });
}

async function getLatestActivity(status: EventStatus, reportingPeriod?: CostPeriod) {
  const periodFilter = reportingPeriod ? "AND received_at >= ? AND received_at < ?" : "";
  const statement = workspaceDb().prepare(`
    SELECT id, workflow, model_name AS model, received_at AS receivedAt,
      error_message AS errorMessage
    FROM usage_events
    WHERE status = ?
      ${periodFilter}
    ORDER BY received_at DESC
    LIMIT 1
  `);
  const row = await measureDbQuery(`cost_lab.overview.latest_${status}`, () => (reportingPeriod
    ? statement.bind(status, reportingPeriod.start.toISOString(), reportingPeriod.endExclusive.toISOString())
    : statement.bind(status)).first<Row>());
  return row ? {
    id: String(row.id),
    workflow: String(row.workflow),
    model: String(row.model),
    receivedAt: String(row.receivedAt),
    errorMessage: row.errorMessage == null ? null : String(row.errorMessage),
  } : null;
}

/** Aggregated, bounded data for the AI Cost Lab dashboard. */
export async function getCostLabOverview(input: Date | CostPeriod = new Date(), now = new Date()) {
  const defaultBounds = input instanceof Date ? periodBounds(input) : null;
  const start = input instanceof Date ? defaultBounds!.start : input.start.toISOString();
  const end = input instanceof Date ? defaultBounds!.end : input.endExclusive.toISOString();
  const finalDayStart = new Date(new Date(end).getTime() - 86_400_000).toISOString();
  const bounds = {
    start,
    end,
    today: input instanceof Date ? defaultBounds!.today : finalDayStart,
    tomorrow: input instanceof Date ? defaultBounds!.tomorrow : end,
  };
  const reportingPeriod = input instanceof Date ? undefined : input;
  const [
    summary,
    issueSummary,
    dailyResult,
    providerSpend,
    workflowSpend,
    modelSpend,
    componentResult,
    dailyTokenResult,
    providerTokens,
    workflowTokens,
    modelTokens,
    lastSuccess,
    lastFailure,
    rateSummary,
    budget,
    exchangeRate,
    telemetry,
  ] = await Promise.all([
    measureDbQuery("cost_lab.overview.summary", () => workspaceDb().prepare(`
      SELECT COUNT(*) AS totalEvents,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successfulEvents,
        SUM(CASE WHEN status = 'success' AND estimated_cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS successfulResolvedEvents,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedEvents,
        SUM(CASE WHEN calculation_status = 'unresolved' THEN 1 ELSE 0 END) AS unresolvedEvents,
        SUM(input_tokens) AS inputTokens,
        SUM(cached_input_tokens) AS cachedInputTokens,
        SUM(output_tokens) AS outputTokens,
        SUM(reasoning_tokens) AS reasoningTokens,
        SUM(credit_count) AS creditCount,
        SUM(page_count) AS pageCount,
        SUM(search_count) AS searchCount,
        SUM(COALESCE(estimated_cost_usd_micros, 0)) AS spendUsdMicros,
        SUM(CASE WHEN status = 'success' THEN COALESCE(estimated_cost_usd_micros, 0) ELSE 0 END) AS successfulSpendUsdMicros,
        SUM(CASE WHEN timestamp >= ? AND timestamp < ? THEN COALESCE(estimated_cost_usd_micros, 0) ELSE 0 END) AS spendTodayUsdMicros,
        SUM(COALESCE(estimated_cost_sek_micros, 0)) AS spendSekMicros,
        SUM(CASE WHEN estimated_cost_sek_micros IS NOT NULL THEN 1 ELSE 0 END) AS sekEvents,
        SUM(CASE WHEN estimated_cost_usd_micros IS NOT NULL AND estimated_cost_sek_micros IS NULL THEN 1 ELSE 0 END) AS missingSek,
        MAX(received_at) AS latestReceivedAt
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ?
    `).bind(bounds.today, bounds.tomorrow, bounds.start, bounds.end).first<Row>()),
    measureDbQuery("cost_lab.overview.issues", () => workspaceDb().prepare(`
      SELECT COUNT(*) AS openIssues,
        SUM(CASE WHEN severity IN ('high', 'critical') THEN 1 ELSE 0 END) AS highIssues
      FROM issues WHERE status = 'open' AND detected_at >= ? AND detected_at < ?
    `).bind(bounds.start, bounds.end).first<Row>()),
    measureDbQuery("cost_lab.overview.daily_spend", () => workspaceDb().prepare(`
      SELECT substr(timestamp, 1, 10) AS day,
        SUM(COALESCE(estimated_cost_usd_micros, 0)) AS valueMicros
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ?
      GROUP BY substr(timestamp, 1, 10)
      ORDER BY day
    `).bind(bounds.start, bounds.end).all<Row>()),
    getBreakdown("provider_spend", "p.name", "JOIN providers p ON p.id = u.provider_id", bounds.start, bounds.end),
    getBreakdown("workflow_spend", "u.workflow", "", bounds.start, bounds.end),
    getBreakdown("model_spend", "u.model_name", "", bounds.start, bounds.end),
    measureDbQuery("cost_lab.overview.component_spend", () => workspaceDb().prepare(`
      SELECT
        SUM(CASE WHEN u.input_tokens > 0 AND r.input_rate_micros > 0
          THEN ROUND(u.input_tokens * r.input_rate_micros / 1000000.0) ELSE 0 END) AS inputTokensMicros,
        SUM(CASE WHEN u.cached_input_tokens > 0 AND r.cached_input_rate_micros > 0
          THEN ROUND(u.cached_input_tokens * r.cached_input_rate_micros / 1000000.0) ELSE 0 END) AS cachedInputTokensMicros,
        SUM(CASE WHEN u.output_tokens > 0 AND r.output_rate_micros > 0
          THEN ROUND(u.output_tokens * r.output_rate_micros / 1000000.0) ELSE 0 END) AS outputTokensMicros,
        SUM(CASE WHEN u.reasoning_tokens > 0 AND r.reasoning_rate_micros > 0
          THEN ROUND(u.reasoning_tokens * r.reasoning_rate_micros / 1000000.0) ELSE 0 END) AS reasoningTokensMicros,
        SUM(CASE WHEN r.billing_unit = 'per request' AND u.tool_calls > 0 AND r.unit_rate_micros > 0
          THEN ROUND(u.tool_calls * r.unit_rate_micros) ELSE 0 END) AS toolCallsMicros,
        SUM(CASE WHEN r.billing_unit = 'per page' AND u.page_count > 0 AND r.unit_rate_micros > 0
          THEN ROUND(u.page_count * r.unit_rate_micros) ELSE 0 END) AS pagesMicros,
        SUM(CASE WHEN r.billing_unit = 'per search' AND u.search_count > 0 AND r.unit_rate_micros > 0
          THEN ROUND(u.search_count * r.unit_rate_micros) ELSE 0 END) AS searchesMicros,
        SUM(CASE WHEN r.billing_unit = 'per credit' AND u.credit_count > 0 AND r.unit_rate_micros > 0
          THEN ROUND(u.credit_count * r.unit_rate_micros) ELSE 0 END) AS creditsMicros,
        SUM(CASE WHEN r.billing_unit = 'per browser minute' AND u.browser_minutes > 0 AND r.unit_rate_micros > 0
          THEN ROUND(u.browser_minutes * r.unit_rate_micros) ELSE 0 END) AS browserMinutesMicros
      FROM usage_events u
      JOIN rate_versions r ON r.id = u.rate_version_id
      WHERE u.timestamp >= ? AND u.timestamp < ?
    `).bind(bounds.start, bounds.end).first<Row>()),
    measureDbQuery("cost_lab.overview.daily_tokens", () => workspaceDb().prepare(`
      SELECT substr(timestamp, 1, 10) AS day,
        SUM(input_tokens + cached_input_tokens + output_tokens + reasoning_tokens) AS value
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ?
      GROUP BY substr(timestamp, 1, 10)
      ORDER BY day
    `).bind(bounds.start, bounds.end).all<Row>()),
    getTokenBreakdown("provider_tokens", "p.name", "JOIN providers p ON p.id = u.provider_id", bounds.start, bounds.end),
    getTokenWorkflowBreakdown(bounds.start, bounds.end),
    getTokenBreakdown("model_tokens", "u.model_name", "", bounds.start, bounds.end),
    getLatestActivity("success", reportingPeriod),
    getLatestActivity("failed", reportingPeriod),
    measureDbQuery("cost_lab.overview.rate_freshness", () => workspaceDb().prepare(`
      SELECT COUNT(*) AS activeRates,
        MAX(last_verified_at) AS latestVerification,
        (SELECT product_name FROM rate_versions WHERE status = 'active'
          ORDER BY last_verified_at ASC LIMIT 1) AS stalestRateName,
        (SELECT last_verified_at FROM rate_versions WHERE status = 'active'
          ORDER BY last_verified_at ASC LIMIT 1) AS stalestRateVerification
      FROM rate_versions WHERE status = 'active'
    `).first<Row>()),
    getBudget(new Date(new Date(bounds.end).getTime() - 1)),
    getExchangeRate(new Date(new Date(bounds.end).getTime() - 1)),
    measureDbQuery("cost_lab.telemetry.status", () => getCostLabTelemetryStatus(workspaceDb(), now)),
  ]);

  const dailyByDate = new Map(dailyResult.results.map((row) => [String(row.day), money(row.valueMicros) ?? 0]));
  const firstDay = new Date(bounds.start);
  const dayCount = Math.max(0, Math.round((new Date(bounds.end).getTime() - firstDay.getTime()) / 86_400_000));
  const dailySpend = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(firstDay.getTime() + index * 86_400_000);
    const key = date.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(date);
    return { label, value: dailyByDate.get(key) ?? 0 };
  });
  const dailyTokensByDate = new Map(
    dailyTokenResult.results.map((row) => [String(row.day), number(row.value)]),
  );
  const dailyTokens = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(firstDay.getTime() + index * 86_400_000);
    const key = date.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(date);
    return { label, value: dailyTokensByDate.get(key) ?? 0 };
  });

  const tokenUsage = {
    input: number(summary?.inputTokens),
    cachedInput: number(summary?.cachedInputTokens),
    output: number(summary?.outputTokens),
    reasoning: number(summary?.reasoningTokens),
  };

  return {
    summary: {
      totalEvents: number(summary?.totalEvents),
      successfulEvents: number(summary?.successfulEvents),
      successfulResolvedEvents: number(summary?.successfulResolvedEvents),
      failedEvents: number(summary?.failedEvents),
      unresolvedEvents: number(summary?.unresolvedEvents),
      totalTokens: tokenUsage.input + tokenUsage.cachedInput + tokenUsage.output + tokenUsage.reasoning,
      ...tokenUsage,
      creditCount: number(summary?.creditCount),
      pageCount: number(summary?.pageCount),
      searchCount: number(summary?.searchCount),
      spendUsd: money(summary?.spendUsdMicros) ?? 0,
      successfulSpendUsd: money(summary?.successfulSpendUsdMicros) ?? 0,
      spendTodayUsd: money(summary?.spendTodayUsdMicros) ?? 0,
      spendSek: money(summary?.spendSekMicros) ?? 0,
      sekEvents: number(summary?.sekEvents),
      missingSek: number(summary?.missingSek),
      latestReceivedAt: summary?.latestReceivedAt == null ? null : String(summary.latestReceivedAt),
    },
    issues: {
      open: number(issueSummary?.openIssues),
      high: number(issueSummary?.highIssues),
    },
    dailySpend,
    dailyTokens,
    providerSpend,
    workflowSpend,
    modelSpend,
    providerTokens,
    workflowTokens,
    modelTokens,
    tokenMix: [
      { label: "Uncached input", value: tokenUsage.input },
      { label: "Cached input", value: tokenUsage.cachedInput },
      { label: "Output", value: tokenUsage.output },
      { label: "Reasoning", value: tokenUsage.reasoning },
    ].filter((item) => item.value > 0),
    componentSpend: ([
      ["input tokens", componentResult?.inputTokensMicros],
      ["cached input tokens", componentResult?.cachedInputTokensMicros],
      ["output tokens", componentResult?.outputTokensMicros],
      ["reasoning tokens", componentResult?.reasoningTokensMicros],
      ["tool calls", componentResult?.toolCallsMicros],
      ["pages", componentResult?.pagesMicros],
      ["searches", componentResult?.searchesMicros],
      ["credits", componentResult?.creditsMicros],
      ["browser minutes", componentResult?.browserMinutesMicros],
    ] as const)
      .map(([label, value]): Breakdown => ({ label, value: money(value) ?? 0 }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value),
    activity: { lastSuccess, lastFailure },
    rates: {
      active: number(rateSummary?.activeRates),
      latestVerification: rateSummary?.latestVerification == null
        ? null
        : `${String(rateSummary.latestVerification)}T00:00:00Z`,
      stalest: rateSummary?.stalestRateName == null ? null : {
        name: String(rateSummary.stalestRateName),
        lastVerifiedAt: String(rateSummary.stalestRateVerification),
      },
    },
    budget,
    exchangeRate,
    telemetry,
  };
}

/** Aggregates used by the full cost-analysis page without returning event rows. */
/** Rows for the company and task totals: every workflow in the period, priced or not, including search and capture. */
const SPEND_TOTALS_TTL_MS = 120_000;
const spendTotalsCache = new Map<string, { at: number; rows: Promise<SpendTotalRow[]> }>();

/** The dashboard and every deploy smoke check load this; repeat views within two minutes reuse one read. */
export function getSpendTotalRows(period: { start: Date; endExclusive: Date }): Promise<SpendTotalRow[]> {
  const key = `${currentWorkspace().id}|${period.start.toISOString()}|${period.endExclusive.toISOString()}`;
  const cached = spendTotalsCache.get(key);
  if (cached && Date.now() - cached.at < SPEND_TOTALS_TTL_MS) return cached.rows;
  const rows = readSpendTotalRows(period);
  spendTotalsCache.set(key, { at: Date.now(), rows });
  // A failed read must not be served again; drop it so the next view retries.
  rows.catch(() => { if (spendTotalsCache.get(key)?.rows === rows) spendTotalsCache.delete(key); });
  if (spendTotalsCache.size > 50) spendTotalsCache.delete(spendTotalsCache.keys().next().value!);
  return rows;
}

async function readSpendTotalRows(period: { start: Date; endExclusive: Date }): Promise<SpendTotalRow[]> {
  const result = await measureDbQuery("cost_lab.costs.spend_totals", () => workspaceDb().prepare(`
    SELECT u.workflow,
      COALESCE(metadata_company.name, scan_company.name, evidence_company.name, proposal_company.name, dossier_company.name, operation_company.name) AS companyName,
      SUM(COALESCE(u.estimated_cost_usd_micros, 0)) AS costMicros,
      SUM(u.credit_count) AS credits
    FROM usage_events u
    LEFT JOIN ci_companies metadata_company ON metadata_company.id = json_extract(u.metadata_json, '$.company_id')
    ${workflowContextJoins()}
    WHERE u.timestamp >= ? AND u.timestamp < ?
    GROUP BY u.workflow, companyName
  `).bind(period.start.toISOString(), period.endExclusive.toISOString()).all<Row>());
  return result.results.map((row) => ({
    workflow: String(row.workflow),
    companyName: row.companyName == null ? null : String(row.companyName),
    costUsd: money(row.costMicros) ?? 0,
    credits: number(row.credits),
  }));
}

export async function getCostLabCostOverview(input: Date | CostPeriod = new Date()) {
  const bounds = input instanceof Date
    ? periodBounds(input)
    : { start: input.start.toISOString(), end: input.endExclusive.toISOString() };
  const { start, end } = bounds;
  const [summary, dailyResult, workflowResult, unitEconomicsResult, taskResult, runResult] = await Promise.all([
    measureDbQuery("cost_lab.costs.summary", () => workspaceDb().prepare(`
      SELECT COUNT(*) AS totalEvents,
        SUM(CASE WHEN estimated_cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS resolvedEvents,
        SUM(CASE WHEN status = 'success' AND estimated_cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS successfulResolvedEvents,
        SUM(COALESCE(estimated_cost_usd_micros, 0)) AS estimatedMicros,
        SUM(COALESCE(confirmed_cost_usd_micros, 0)) AS confirmedMicros,
        SUM(CASE WHEN confirmed_cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS confirmedEvents,
        SUM(CASE WHEN calculation_status = 'unresolved' THEN 1 ELSE 0 END) AS unresolvedEvents,
        SUM(CASE WHEN status = 'success' THEN COALESCE(estimated_cost_usd_micros, 0) ELSE 0 END) AS successfulMicros
      FROM usage_events WHERE timestamp >= ? AND timestamp < ?
    `).bind(start, end).first<Row>()),
    measureDbQuery("cost_lab.costs.daily_spend", () => workspaceDb().prepare(`
      SELECT substr(timestamp, 1, 10) AS day,
        SUM(COALESCE(estimated_cost_usd_micros, 0)) AS valueMicros
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ?
      GROUP BY substr(timestamp, 1, 10)
      ORDER BY day
    `).bind(start, end).all<Row>()),
    getCostWorkflowBreakdown("workflow_spend", start, end, false),
    getCostWorkflowBreakdown("unit_economics", start, end, true),
    measureDbQuery("cost_lab.costs.workflow_tasks", () => workspaceDb().prepare(`
      SELECT workflow, task, SUM(estimated_cost_usd_micros) AS valueMicros
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ? AND status = 'success'
        AND estimated_cost_usd_micros IS NOT NULL
      GROUP BY workflow, task ORDER BY workflow, valueMicros DESC
    `).bind(start, end).all<Row>()),
    measureDbQuery("cost_lab.costs.workflow_runs", () => workspaceDb().prepare(`
      SELECT workflow, COUNT(DISTINCT COALESCE(trace_id, external_event_id)) AS runs
      FROM usage_events
      WHERE timestamp >= ? AND timestamp < ? AND status = 'success'
        AND estimated_cost_usd_micros IS NOT NULL
      GROUP BY workflow
    `).bind(start, end).all<Row>()),
  ]);

  const dailyByDate = new Map(dailyResult.results.map((row) => [String(row.day), money(row.valueMicros) ?? 0]));
  const firstDay = new Date(start);
  const lastDay = new Date(end);
  const dayCount = Math.max(0, Math.round((lastDay.getTime() - firstDay.getTime()) / 86_400_000));
  const dailySpend = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(firstDay.getTime() + index * 86_400_000);
    const key = date.toISOString().slice(0, 10);
    return {
      date: key,
      label: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(date),
      value: dailyByDate.get(key) ?? 0,
    };
  });

  const runs = new Map(runResult.results.map((row) => [String(row.workflow), Math.max(1, number(row.runs))]));
  const workflowComponents: Record<string, Breakdown[]> = {};
  for (const row of taskResult.results) {
    const workflow = String(row.workflow);
    (workflowComponents[workflow] ??= []).push({
      label: taskDisplayLabel(String(row.task)),
      value: (money(row.valueMicros) ?? 0) / (runs.get(workflow) ?? 1),
    });
  }
  const workflowContext = new Map(unitEconomicsResult.map((item) => [item.id, item]));
  const workflowComposition = Object.entries(workflowComponents)
    .map(([id, components]) => {
      const context = workflowContext.get(id);
      return {
        id,
        label: context?.label ?? workflowActionLabel(id),
        detail: context?.detail,
        components,
      };
    })
    .sort((a, b) => {
      const aTotal = a.components.reduce((sum, item) => sum + item.value, 0);
      const bTotal = b.components.reduce((sum, item) => sum + item.value, 0);
      return bTotal - aTotal;
    });

  return {
    summary: {
      totalEvents: number(summary?.totalEvents),
      resolvedEvents: number(summary?.resolvedEvents),
      successfulResolvedEvents: number(summary?.successfulResolvedEvents),
      estimated: money(summary?.estimatedMicros) ?? 0,
      confirmed: money(summary?.confirmedMicros) ?? 0,
      confirmedEvents: number(summary?.confirmedEvents),
      unresolvedEvents: number(summary?.unresolvedEvents),
      successfulSpend: money(summary?.successfulMicros) ?? 0,
    },
    workflowSpend: workflowResult,
    costPerSuccessfulOperation: unitEconomicsResult,
    workflowComposition,
    dailySpend,
  };
}

/** Full issue rows plus bounded diagnostics aggregates; no usage/rate tables are loaded. */
export async function getCostLabIssueOverview(input: Date | CostPeriod = new Date(), now = new Date()) {
  const reportingPeriod = input instanceof Date ? undefined : input;
  const defaultCutoff = new Date((input instanceof Date ? input : now).getTime() - 86_400_000).toISOString();
  const start = reportingPeriod?.start.toISOString() ?? defaultCutoff;
  const end = reportingPeriod?.endExclusive.toISOString() ?? (input instanceof Date ? input.toISOString() : now.toISOString());
  const [issueRows, eventSummary, rateSummary, exchangeRate] = await Promise.all([
    getIssues(reportingPeriod),
    measureDbQuery("cost_lab.issues.event_summary", () => workspaceDb().prepare(`
      SELECT
        COUNT(*) AS recentEvents,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS recentFailed,
        SUM(CASE WHEN calculation_status = 'unresolved' THEN 1 ELSE 0 END) AS unresolved,
        COUNT(DISTINCT CASE WHEN calculation_status = 'unresolved' THEN model_name END) AS unresolvedModels,
        MAX(CASE WHEN status = 'success' THEN received_at END) AS latestSuccess
      FROM usage_events WHERE timestamp >= ? AND timestamp < ?
    `).bind(start, end).first<Row>()),
    measureDbQuery("cost_lab.issues.rate_summary", () => workspaceDb().prepare(`
      SELECT
        SUM(CASE WHEN status = 'active' AND julianday(?) - julianday(last_verified_at) > 7 THEN 1 ELSE 0 END) AS staleRates,
        SUM(CASE WHEN status = 'active' AND source_type = 'manual' THEN 1 ELSE 0 END) AS manualRates
      FROM rate_versions
    `).bind(now.toISOString()).first<Row>()),
    getExchangeRate(new Date(new Date(end).getTime() - 1)),
  ]);
  return {
    issues: issueRows,
    summary: {
      recentEvents: number(eventSummary?.recentEvents),
      recentFailed: number(eventSummary?.recentFailed),
      unresolved: number(eventSummary?.unresolved),
      unresolvedModels: number(eventSummary?.unresolvedModels),
      latestSuccess: eventSummary?.latestSuccess == null ? null : String(eventSummary.latestSuccess),
      staleRates: number(rateSummary?.staleRates),
      manualRates: number(rateSummary?.manualRates),
    },
    exchangeRate,
  };
}

/** Detailed table data is opt-in so pages cannot accidentally load every table. */
export async function getCostLabDetail(options: DetailOptions, now = new Date()) {
  const [events, rates, issues, subscriptions, budget, exchangeRate, telemetry] = await Promise.all([
    options.events ? getUsageEvents(options.reportingPeriod) : Promise.resolve([]),
    options.rates ? getRates(options.reportingPeriod) : Promise.resolve([]),
    options.issues ? getIssues(options.reportingPeriod) : Promise.resolve([]),
    options.subscriptions ? getSubscriptions(options.reportingPeriod) : Promise.resolve([]),
    options.budget ? getBudget(now) : Promise.resolve(null),
    options.exchangeRate ? getExchangeRate(now) : Promise.resolve(null),
    options.telemetry
      ? measureDbQuery("cost_lab.telemetry.status", () => getCostLabTelemetryStatus(workspaceDb(), now))
      : Promise.resolve(null),
  ]);
  return { events, rates, issues, subscriptions, budget, exchangeRate, telemetry };
}

export async function getUsageEvent(id: string): Promise<UsageEvent | null> {
  const [row] = await measureDbQuery("cost_lab.usage_event.by_id", () => getDb()
    .select({
      id: usageEvents.id,
      externalEventId: usageEvents.externalEventId,
      timestamp: usageEvents.timestamp,
      receivedAt: usageEvents.receivedAt,
      project: projects.slug,
      projectName: projects.name,
      module: usageEvents.module,
      workflow: usageEvents.workflow,
      task: usageEvents.task,
      provider: providers.slug,
      providerName: providers.name,
      providerWebsiteUrl: providers.websiteUrl,
      model: usageEvents.modelName,
      environment: usageEvents.environment,
      inputTokens: usageEvents.inputTokens,
      cachedInputTokens: usageEvents.cachedInputTokens,
      outputTokens: usageEvents.outputTokens,
      reasoningTokens: usageEvents.reasoningTokens,
      toolCalls: usageEvents.toolCalls,
      pageCount: usageEvents.pageCount,
      searchCount: usageEvents.searchCount,
      browserMinutes: usageEvents.browserMinutes,
      latencyMs: usageEvents.latencyMs,
      retryCount: usageEvents.retryCount,
      status: usageEvents.status,
      requestId: usageEvents.requestId,
      traceId: usageEvents.traceId,
      promptVersion: usageEvents.promptVersion,
      estimatedCostUsdMicros: usageEvents.estimatedCostUsdMicros,
      estimatedCostSekMicros: usageEvents.estimatedCostSekMicros,
      confirmedCostUsdMicros: usageEvents.confirmedCostUsdMicros,
      providerReportedCostUsdMicros: usageEvents.providerReportedCostUsdMicros,
      calculationStatus: usageEvents.calculationStatus,
      rateVersionId: usageEvents.rateVersionId,
      errorMessage: usageEvents.errorMessage,
      metadataJson: usageEvents.metadataJson,
      rawUsageJson: usageEvents.rawUsageJson,
      rateLabel: rateVersions.productName,
      rateEffectiveDate: rateVersions.effectiveFrom,
      rateSource: rateVersions.sourceNote,
    })
    .from(usageEvents)
    .innerJoin(projects, eq(projects.id, usageEvents.projectId))
    .innerJoin(providers, eq(providers.id, usageEvents.providerId))
    .leftJoin(rateVersions, eq(rateVersions.id, usageEvents.rateVersionId))
    .where(eq(usageEvents.id, id))
    .limit(1));
  return row ? mapUsageEvent(row) : null;
}

export async function getRate(id: string): Promise<RateDefinition | null> {
  const [row] = await measureDbQuery("cost_lab.rate.by_id", () => getDb()
    .select({
      id: rateVersions.id,
      provider: providers.slug,
      providerName: providers.name,
      model: models.providerModelId,
      name: rateVersions.productName,
      billingUnit: rateVersions.billingUnit,
      inputRateMicros: rateVersions.inputRate,
      cachedInputRateMicros: rateVersions.cachedInputRate,
      outputRateMicros: rateVersions.outputRate,
      reasoningRateMicros: rateVersions.reasoningRate,
      unitRateMicros: rateVersions.unitRate,
      currency: rateVersions.currency,
      effectiveFrom: rateVersions.effectiveFrom,
      effectiveTo: rateVersions.effectiveTo,
      sourceUrl: rateVersions.sourceUrl,
      sourceNote: rateVersions.sourceNote,
      sourceType: rateVersions.sourceType,
      lastVerifiedAt: rateVersions.lastVerifiedAt,
      status: rateVersions.status,
    })
    .from(rateVersions)
    .innerJoin(providers, eq(providers.id, rateVersions.providerId))
    .leftJoin(models, eq(models.id, rateVersions.modelId))
    .where(eq(rateVersions.id, id))
    .limit(1));
  return row ? mapRate(row) : null;
}

export async function getCostLabTelemetry(now = new Date()) {
  return getCostLabTelemetryStatus(workspaceDb(), now);
}

export async function getShellStatus() {
  const startedAt = Date.now();
  try {
    const [row, telemetry] = await Promise.all([workspaceDb().prepare(`
      SELECT p.name AS projectName, u.environment, u.received_at AS receivedAt
      FROM projects p
      LEFT JOIN usage_events u ON u.project_id = p.id
      WHERE p.slug = 'pmm-os'
      ORDER BY u.received_at DESC LIMIT 1
    `).first<Row>(), getCostLabTelemetryStatus(workspaceDb())]);
    return {
      connected: true,
      projectName: row?.projectName ? String(row.projectName) : "PMM OS",
      environment: row?.environment == null ? null : String(row.environment),
      receivedAt: row?.receivedAt == null ? null : String(row.receivedAt),
      latencyMs: Date.now() - startedAt,
      telemetryStatus:
        telemetry.total_router_attempts === 0 && telemetry.total_usage_events === 0
          ? "no_data"
          : telemetry.status as "operational" | "degraded" | "no_data",
      unmappedAttempts: telemetry.unmapped_router_attempts,
    };
  } catch {
    return {
      connected: false,
      projectName: "PMM OS",
      environment: null,
      receivedAt: null,
      latencyMs: null,
      telemetryStatus: "degraded" as const,
      unmappedAttempts: 0,
    };
  }
}
