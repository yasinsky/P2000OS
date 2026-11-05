import { CREDENTIAL_PROVIDERS, type CredentialProvider } from "./credentials/catalog";
import { resolveKey } from "./credentials/runtime";
import { and, desc, eq, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { exchangeRates, usageEvents } from "../db/schema";
import type { UsageRepository } from "./ingestion-service";
import { measureDbQuery } from "./monitoring";
import type { RateDefinition } from "./types";
import type { UsageEventPayload } from "./usage-schema";

const MICROS = 1_000_000;

export type D1UsageRepositoryOptions = {
  now?: () => Date;
  id?: () => string;
};

function usdMicros(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value * MICROS)
    : null;
}

const privateTelemetryKey =
  /(?:^|_)(?:api_?key|authorization|credential|secret|prompt|request_?input|response_?output|evidence_?body|content_?body)(?:_|$)/i;

export function sanitizeTelemetryObject(
  value: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      if (privateTelemetryKey.test(key)) return [];
      if (
        typeof item === "string" ||
        typeof item === "number" ||
        typeof item === "boolean" ||
        item === null
      ) {
        return [[key, item] as const];
      }
      return [];
    }),
  );
}

function fingerprintPart(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function issueFingerprint(input: {
  type: string;
  provider: string;
  model?: string;
  workflow: string;
}) {
  return [input.type, input.provider, input.model || input.workflow]
    .map(fingerprintPart)
    .join("|");
}

/** Which key paid for this call, taken from the workspace that is making it. */
function keySourceFor(provider: string) {
  return (CREDENTIAL_PROVIDERS as string[]).includes(provider) ? (resolveKey(provider as CredentialProvider)?.source ?? "pooled") : "pooled";
}

export class D1UsageRepository implements UsageRepository {
  private readonly now: () => Date;
  private readonly id: () => string;
  private readonly orm;

  constructor(
    private readonly db: D1Database,
    options: D1UsageRepositoryOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? (() => crypto.randomUUID());
    this.orm = drizzle(db);
  }

  async findDuplicate(externalEventId: string) {
    const [row] = await measureDbQuery("usage_repository.find_duplicate", () => this.orm
      .select({
        id: usageEvents.id,
        calculationStatus: usageEvents.calculationStatus,
      })
      .from(usageEvents)
      .where(eq(usageEvents.externalEventId, externalEventId))
      .limit(1));
    return row ? {
      id: row.id,
      calculationStatus: row.calculationStatus as "estimated" | "unresolved",
    } : null;
  }

  async findRate(provider: string, model: string, timestamp: string) {
    const row = await this.db
      .prepare(
        `SELECT r.id, p.slug AS provider, p.name AS providerName,
          m.provider_model_id AS model, r.product_name AS name,
          r.billing_unit AS billingUnit, r.currency,
          r.input_rate_micros AS inputRate,
          r.cached_input_rate_micros AS cachedInputRate,
          r.output_rate_micros AS outputRate,
          r.reasoning_rate_micros AS reasoningRate,
          r.unit_rate_micros AS unitRate, r.effective_from AS effectiveFrom,
          r.effective_to AS effectiveTo, r.source_url AS sourceUrl,
          r.source_note AS sourceNote, r.source_type AS sourceType,
          r.last_verified_at AS lastVerifiedAt, r.status
        FROM rate_versions r
        JOIN providers p ON p.id = r.provider_id
        LEFT JOIN models m ON m.id = r.model_id
        WHERE p.slug = ?
          AND (m.provider_model_id = ? OR ? LIKE m.provider_model_id || '-%')
          AND r.status = 'active'
          AND r.effective_from <= ?
          AND (r.effective_to IS NULL OR r.effective_to > ?)
        ORDER BY (m.provider_model_id = ?) DESC, r.effective_from DESC LIMIT 1`,
      )
      .bind(provider, model, model, timestamp, timestamp, model)
      .first<Record<string, unknown>>();
    if (!row) return null;
    const fromMicros = (value: unknown) => Number(value ?? 0) / MICROS;
    return {
      ...row,
      inputRate: fromMicros(row.inputRate),
      cachedInputRate: fromMicros(row.cachedInputRate),
      outputRate: fromMicros(row.outputRate),
      reasoningRate: fromMicros(row.reasoningRate),
      unitRate: fromMicros(row.unitRate),
    } as RateDefinition;
  }

  async findExchangeRate(timestamp: string) {
    const [row] = await measureDbQuery("usage_repository.find_exchange_rate", () => this.orm
      .select({ rate: exchangeRates.rateMillionths })
      .from(exchangeRates)
      .where(and(
        eq(exchangeRates.baseCurrency, "USD"),
        eq(exchangeRates.quoteCurrency, "SEK"),
        lte(exchangeRates.effectiveDate, timestamp.slice(0, 10)),
      ))
      .orderBy(desc(exchangeRates.effectiveDate))
      .limit(1));
    return row ? row.rate / MICROS : null;
  }

  async storeEvent(
    payload: UsageEventPayload,
    calculation: Parameters<UsageRepository["storeEvent"]>[1],
    rate: RateDefinition | null,
    options: Parameters<UsageRepository["storeEvent"]>[3],
  ) {
    const [project, provider] = await Promise.all([
      this.db
        .prepare("SELECT id FROM projects WHERE slug = ? LIMIT 1")
        .bind(payload.project)
        .first<{ id: string }>(),
      this.db
        .prepare("SELECT id FROM providers WHERE slug = ? LIMIT 1")
        .bind(payload.provider)
        .first<{ id: string }>(),
    ]);
    if (!project || !provider) {
      throw new Error(
        `Cost Lab reference mapping is missing for project=${payload.project} provider=${payload.provider}`,
      );
    }
    const model = await this.db
      .prepare(
        `SELECT id FROM models
         WHERE provider_id = ?
           AND (provider_model_id = ? OR ? LIKE provider_model_id || '-%')
         ORDER BY (provider_model_id = ?) DESC, length(provider_model_id) DESC
         LIMIT 1`,
      )
      .bind(provider.id, payload.model, payload.model, payload.model)
      .first<{ id: string }>();
    const id = this.id();
    const providerReportedUsdMicros = usdMicros(
      payload.metadata.provider_reported_cost_usd,
    );
    const estimatedUsdMicros =
      options?.trustedEstimatedCostUsdMicros ?? calculation.totalUsdMicros;
    const estimatedSekMicros =
      estimatedUsdMicros == null || calculation.exchangeRate == null
        ? null
        : Math.round(estimatedUsdMicros * calculation.exchangeRate);
    const providerReportedSekMicros =
      providerReportedUsdMicros == null || calculation.exchangeRate == null
        ? null
        : Math.round(providerReportedUsdMicros * calculation.exchangeRate);
    await this.db
      .prepare(
        `INSERT INTO usage_events (
          id, external_event_id, timestamp, received_at, project_id, module,
          workflow, task, provider_id, model_id, model_name, environment,
          input_tokens, cached_input_tokens, output_tokens, reasoning_tokens,
          image_units, audio_units, tool_calls, page_count, search_count,
          credit_count, browser_minutes, latency_ms, retry_count, status, request_id, trace_id,
          prompt_version, estimated_cost_usd_micros, estimated_cost_sek_micros,
          provider_reported_cost_usd_micros, provider_reported_cost_sek_micros,
          confirmed_cost_usd_micros, confirmed_cost_sek_micros, rate_version_id,
          calculation_status, error_code, error_message, metadata_json,
          raw_usage_json, key_source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        payload.external_event_id,
        payload.timestamp,
        this.now().toISOString(),
        project.id,
        payload.module,
        payload.workflow,
        payload.task,
        provider.id,
        model?.id ?? null,
        payload.model,
        payload.environment,
        payload.usage.input_tokens,
        payload.usage.cached_input_tokens,
        payload.usage.output_tokens,
        payload.usage.reasoning_tokens,
        payload.usage.image_units,
        payload.usage.audio_units,
        payload.usage.tool_calls,
        payload.usage.page_count,
        payload.usage.search_count,
        payload.usage.credit_count,
        payload.usage.browser_minutes,
        payload.latency_ms,
        payload.retry_count,
        payload.status,
        payload.request_id ?? null,
        payload.trace_id ?? null,
        payload.prompt_version ?? null,
        estimatedUsdMicros,
        estimatedSekMicros,
        providerReportedUsdMicros,
        providerReportedSekMicros,
        rate?.id ?? null,
        calculation.status,
        payload.status === "failed" ? "PROVIDER_OPERATION_FAILED" : null,
        payload.status === "failed" ? "Provider operation failed" : null,
        JSON.stringify(sanitizeTelemetryObject(payload.metadata)),
        JSON.stringify(sanitizeTelemetryObject(payload.raw_usage)),
        keySourceFor(payload.provider),
      )
      .run();
    return { id, calculationStatus: calculation.status };
  }

  async createIssue(input: Parameters<UsageRepository["createIssue"]>[0]) {
    const [project, provider] = await Promise.all([
      this.db
        .prepare("SELECT id FROM projects WHERE slug = ? LIMIT 1")
        .bind(input.project)
        .first<{ id: string }>(),
      this.db
        .prepare("SELECT id FROM providers WHERE slug = ? LIMIT 1")
        .bind(input.provider)
        .first<{ id: string }>(),
    ]);
    const detectedAt = this.now().toISOString();
    const fingerprint = issueFingerprint(input);
    const issue = await this.db
      .prepare(
        `INSERT INTO issues (
          id, severity, type, title, description, project_id, provider_id,
          usage_event_id, workflow, suggested_action, technical_details_json,
          fingerprint, occurrence_count, status, detected_at
        ) VALUES (?, 'high', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'open', ?)
        ON CONFLICT(fingerprint) WHERE status = 'open' AND fingerprint IS NOT NULL
        DO UPDATE SET
          occurrence_count = issues.occurrence_count + 1,
          detected_at = excluded.detected_at,
          title = excluded.title,
          description = excluded.description,
          project_id = COALESCE(excluded.project_id, issues.project_id),
          provider_id = COALESCE(excluded.provider_id, issues.provider_id),
          usage_event_id = excluded.usage_event_id,
          workflow = excluded.workflow,
          suggested_action = excluded.suggested_action,
          technical_details_json = excluded.technical_details_json
        RETURNING id`,
      )
      .bind(
        this.id(),
        input.type,
        input.title,
        input.description,
        project?.id ?? null,
        provider?.id ?? null,
        input.eventId,
        input.workflow,
        input.suggestedAction,
        JSON.stringify({
          source: input.source ?? "ingestion",
          model: input.model ?? null,
          latest_event_id: input.eventId,
        }),
        fingerprint,
        detectedAt,
      )
      .first<{ id: string }>();
    if (!issue) throw new Error("Cost Lab issue upsert did not return an issue ID");
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO issue_usage_events (
          issue_id, usage_event_id, linked_at
        ) VALUES (?, ?, ?)`,
      )
      .bind(issue.id, input.eventId, detectedAt)
      .run();
  }
}
