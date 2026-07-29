import { env } from "cloudflare:workers";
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
    task: String(row.task),
    provider: String(row.provider),
    providerName: String(row.providerName),
    model: String(row.model),
    environment: String(row.environment),
    inputTokens: number(row.inputTokens),
    cachedInputTokens: number(row.cachedInputTokens),
    outputTokens: number(row.outputTokens),
    reasoningTokens: number(row.reasoningTokens),
    toolCalls: number(row.toolCalls),
    pageCount: number(row.pageCount),
    searchCount: number(row.searchCount),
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

export async function getUsageEvents(): Promise<UsageEvent[]> {
  const result = await env.DB.prepare(`
    SELECT u.id, u.external_event_id AS externalEventId, u.timestamp,
      u.received_at AS receivedAt, p.slug AS project, p.name AS projectName,
      u.module, u.workflow, u.task, pr.slug AS provider, pr.name AS providerName,
      u.model_name AS model, u.environment, u.input_tokens AS inputTokens,
      u.cached_input_tokens AS cachedInputTokens, u.output_tokens AS outputTokens,
      u.reasoning_tokens AS reasoningTokens, u.tool_calls AS toolCalls,
      u.page_count AS pageCount, u.search_count AS searchCount,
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
      r.source_note AS rateSource
    FROM usage_events u
    JOIN projects p ON p.id = u.project_id
    JOIN providers pr ON pr.id = u.provider_id
    LEFT JOIN rate_versions r ON r.id = u.rate_version_id
    ORDER BY u.timestamp DESC
  `).all<Row>();
  return result.results.map(mapUsageEvent);
}

export async function getRates(): Promise<RateDefinition[]> {
  const result = await env.DB.prepare(`
    SELECT r.id, p.slug AS provider, p.name AS providerName,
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
    ORDER BY p.name, r.product_name, r.effective_from DESC
  `).all<Row>();
  return result.results.map(mapRate);
}

export async function getIssues(): Promise<Issue[]> {
  const result = await env.DB.prepare(`
    SELECT i.id, i.severity, i.type, i.title, i.description,
      COALESCE(p.name, 'Not provider-specific') AS provider,
      COALESCE(i.workflow, 'Not workflow-specific') AS workflow,
      u.id AS eventId, i.detected_at AS detectedAt, i.status,
      i.suggested_action AS suggestedAction,
      i.technical_details_json AS technicalDetails
    FROM issues i
    LEFT JOIN providers p ON p.id = i.provider_id
    LEFT JOIN usage_events u ON u.id = i.usage_event_id
    ORDER BY i.detected_at DESC
  `).all<Row>();
  return result.results.map((row) => ({
    id: String(row.id),
    severity: String(row.severity) as Issue["severity"],
    type: String(row.type),
    title: String(row.title),
    description: String(row.description),
    provider: String(row.provider),
    workflow: String(row.workflow),
    eventId: row.eventId == null ? null : String(row.eventId),
    detectedAt: String(row.detectedAt),
    status: String(row.status) as Issue["status"],
    suggestedAction: String(row.suggestedAction),
    technicalDetails: JSON.stringify(jsonObject(row.technicalDetails), null, 2),
  }));
}

export async function getSubscriptions(): Promise<Subscription[]> {
  const result = await env.DB.prepare(`
    SELECT s.id, s.name, p.name AS provider, s.purpose, s.category,
      s.amount_micros AS amountMicros, s.currency,
      s.billing_frequency AS billingFrequency, s.renewal_date AS renewalDate,
      s.status, s.environment, s.cost_classification AS classification
    FROM subscriptions s
    LEFT JOIN providers p ON p.id = s.provider_id
    ORDER BY s.name
  `).all<Row>();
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
      purpose: String(row.purpose),
      category: String(row.category),
      monthlyCost: amount * (monthlyFactor[frequency] ?? 1),
      currency: String(row.currency),
      billingFrequency: frequency,
      renewalDate: row.renewalDate == null ? null : String(row.renewalDate),
      status: String(row.status),
      environment: String(row.environment),
      classification: String(row.classification),
    };
  });
}

export async function getBudget(now = new Date()): Promise<Budget | null> {
  const date = now.toISOString().slice(0, 10);
  const row = await env.DB.prepare(`
    SELECT b.amount_micros AS amountMicros, b.currency,
      b.warning_thresholds_json AS thresholds, b.active_from AS activeFrom,
      b.active_to AS activeTo
    FROM budgets b
    JOIN projects p ON p.id = b.project_id
    WHERE p.slug = 'pmm-os' AND b.active_from <= ?
      AND (b.active_to IS NULL OR b.active_to >= ?)
    ORDER BY b.active_from DESC LIMIT 1
  `).bind(date, date).first<Row>();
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
  const row = await env.DB.prepare(`
    SELECT rate_millionths AS rateMillionths, effective_date AS effectiveDate,
      source, imported_at AS importedAt
    FROM exchange_rates
    WHERE base_currency = 'USD' AND quote_currency = 'SEK'
      AND effective_date <= ?
    ORDER BY effective_date DESC LIMIT 1
  `).bind(date).first<Row>();
  return row ? {
    rate: number(row.rateMillionths) / MICROS,
    effectiveDate: String(row.effectiveDate),
    source: String(row.source),
    importedAt: String(row.importedAt),
  } : null;
}

export async function getCostLabSnapshot(now = new Date()) {
  const [events, rates, issues, subscriptions, budget, exchangeRate, telemetry] = await Promise.all([
    getUsageEvents(),
    getRates(),
    getIssues(),
    getSubscriptions(),
    getBudget(now),
    getExchangeRate(now),
    getCostLabTelemetryStatus(env.DB, now),
  ]);
  return { events, rates, issues, subscriptions, budget, exchangeRate, telemetry };
}

export async function getCostLabTelemetry(now = new Date()) {
  return getCostLabTelemetryStatus(env.DB, now);
}

export async function getShellStatus() {
  const startedAt = Date.now();
  try {
    const [row, telemetry] = await Promise.all([env.DB.prepare(`
      SELECT p.name AS projectName, u.environment, u.received_at AS receivedAt
      FROM projects p
      LEFT JOIN usage_events u ON u.project_id = p.id
      WHERE p.slug = 'pmm-os'
      ORDER BY u.received_at DESC LIMIT 1
    `).first<Row>(), getCostLabTelemetryStatus(env.DB)]);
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
