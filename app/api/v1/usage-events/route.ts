import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import { isValidIngestionKey } from "../../../../lib/api-auth";
import { ingestUsageEvent, type UsageRepository } from "../../../../lib/ingestion-service";
import type { RateDefinition } from "../../../../lib/types";
import { usageEventPayloadSchema } from "../../../../lib/usage-schema";

export const dynamic = "force-dynamic";

const requestWindows = new Map<string, { count: number; resetAt: number }>();

function limited(key: string) {
  const now = Date.now();
  const window = requestWindows.get(key);
  if (!window || window.resetAt <= now) {
    requestWindows.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  window.count += 1;
  return window.count > 60;
}

function repository(): UsageRepository {
  const db = env.DB;
  return {
    async findDuplicate(externalEventId) {
      const row = await db.prepare("SELECT id, calculation_status AS calculationStatus FROM usage_events WHERE external_event_id = ? LIMIT 1").bind(externalEventId).first<{ id: string; calculationStatus: "estimated" | "unresolved" }>();
      return row ?? null;
    },
    async findRate(provider, model, timestamp) {
      const row = await db.prepare(`
        SELECT r.id, p.slug AS provider, p.name AS providerName, m.provider_model_id AS model,
          r.product_name AS name, r.billing_unit AS billingUnit, r.currency,
          r.input_rate_micros AS inputRate, r.cached_input_rate_micros AS cachedInputRate,
          r.output_rate_micros AS outputRate, r.reasoning_rate_micros AS reasoningRate,
          r.unit_rate_micros AS unitRate, r.effective_from AS effectiveFrom,
          r.effective_to AS effectiveTo, r.source_url AS sourceUrl,
          r.source_note AS sourceNote, r.source_type AS sourceType,
          r.last_verified_at AS lastVerifiedAt, r.status
        FROM rate_versions r
        JOIN providers p ON p.id = r.provider_id
        LEFT JOIN models m ON m.id = r.model_id
        WHERE p.slug = ? AND m.provider_model_id = ?
          AND r.effective_from <= ?
          AND (r.effective_to IS NULL OR r.effective_to > ?)
        ORDER BY r.effective_from DESC LIMIT 1
      `).bind(provider, model, timestamp, timestamp).first<Record<string, unknown>>();
      if (!row) return null;
      const micros = (value: unknown) => Number(value ?? 0) / 1_000_000;
      return {
        ...row,
        inputRate: micros(row.inputRate),
        cachedInputRate: micros(row.cachedInputRate),
        outputRate: micros(row.outputRate),
        reasoningRate: micros(row.reasoningRate),
        unitRate: micros(row.unitRate),
      } as RateDefinition;
    },
    async findExchangeRate(timestamp) {
      const date = timestamp.slice(0, 10);
      const row = await db.prepare("SELECT rate_millionths AS rate FROM exchange_rates WHERE base_currency = 'USD' AND quote_currency = 'SEK' AND effective_date <= ? ORDER BY effective_date DESC LIMIT 1").bind(date).first<{ rate: number }>();
      return row ? row.rate / 1_000_000 : null;
    },
    async storeEvent(payload, calculation, rate) {
      const project = await db.prepare("SELECT id FROM projects WHERE slug = ? LIMIT 1").bind(payload.project).first<{ id: string }>();
      const provider = await db.prepare("SELECT id FROM providers WHERE slug = ? LIMIT 1").bind(payload.provider).first<{ id: string }>();
      if (!project || !provider) throw new Error("Project or provider is not configured");
      const model = await db.prepare("SELECT id FROM models WHERE provider_id = ? AND provider_model_id = ? LIMIT 1").bind(provider.id, payload.model).first<{ id: string }>();
      const id = crypto.randomUUID();
      await db.prepare(`
        INSERT INTO usage_events (
          id, external_event_id, timestamp, received_at, project_id, module, workflow, task,
          provider_id, model_id, model_name, environment, input_tokens, cached_input_tokens,
          output_tokens, reasoning_tokens, image_units, audio_units, tool_calls, page_count,
          search_count, browser_minutes, latency_ms, retry_count, status, request_id, trace_id,
          prompt_version, estimated_cost_usd_micros, estimated_cost_sek_micros, rate_version_id,
          calculation_status, error_message, metadata_json, raw_usage_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, payload.external_event_id, payload.timestamp, new Date().toISOString(), project.id,
        payload.module, payload.workflow, payload.task, provider.id, model?.id ?? null, payload.model,
        payload.environment, payload.usage.input_tokens, payload.usage.cached_input_tokens,
        payload.usage.output_tokens, payload.usage.reasoning_tokens, payload.usage.image_units,
        payload.usage.audio_units, payload.usage.tool_calls, payload.usage.page_count,
        payload.usage.search_count, payload.usage.browser_minutes, payload.latency_ms,
        payload.retry_count, payload.status, payload.request_id ?? null, payload.trace_id ?? null,
        payload.prompt_version ?? null, calculation.totalUsdMicros, calculation.totalSekMicros,
        rate?.id ?? null, calculation.status, payload.status === "failed" ? "Provider operation failed" : null,
        JSON.stringify(payload.metadata), JSON.stringify(payload.raw_usage),
      ).run();
      return { id, calculationStatus: calculation.status };
    },
    async createIssue(input) {
      const project = await db.prepare("SELECT id FROM projects WHERE slug = 'pmm-os' LIMIT 1").first<{ id: string }>();
      const provider = await db.prepare("SELECT id FROM providers WHERE slug = ? LIMIT 1").bind(input.provider).first<{ id: string }>();
      await db.prepare(`
        INSERT INTO issues (id, severity, type, title, description, project_id, provider_id, usage_event_id, workflow, suggested_action, technical_details_json, status, detected_at)
        VALUES (?, 'high', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
      `).bind(crypto.randomUUID(), input.type, input.title, input.description, project?.id ?? null, provider?.id ?? null, input.eventId, input.workflow, input.suggestedAction, JSON.stringify({ source: "ingestion" }), new Date().toISOString()).run();
    },
  };
}

export async function POST(request: Request) {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  const configuredKey = process.env.INGESTION_API_KEY;
  const suppliedKey = request.headers.get("x-api-key") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!isValidIngestionKey(configuredKey, suppliedKey)) {
    console.warn(JSON.stringify({ requestId, route: "/api/v1/usage-events", status: "unauthorized", errorCode: "INVALID_API_KEY" }));
    return NextResponse.json({ error: "Unauthorized", request_id: requestId }, { status: 401 });
  }
  if (limited((suppliedKey ?? "").slice(0, 8))) {
    return NextResponse.json({ error: "Rate limit exceeded", request_id: requestId, retry_after_seconds: 60 }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON", request_id: requestId }, { status: 400 });
  }
  const parsed = usageEventPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid usage event", request_id: requestId, details: parsed.error.flatten() }, { status: 422 });
  }

  try {
    const result = await ingestUsageEvent(parsed.data, repository());
    console.info(JSON.stringify({ requestId, traceId: parsed.data.trace_id, route: "/api/v1/usage-events", provider: parsed.data.provider, model: parsed.data.model, workflow: parsed.data.workflow, status: "stored" }));
    return NextResponse.json({ event_id: result.id, calculation_status: result.calculationStatus, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201 });
  } catch (error) {
    console.error(JSON.stringify({ requestId, traceId: parsed.data.trace_id, route: "/api/v1/usage-events", provider: parsed.data.provider, model: parsed.data.model, workflow: parsed.data.workflow, status: "failed", errorCode: "INGESTION_FAILED", message: error instanceof Error ? error.message : "Unknown error" }));
    return NextResponse.json({ error: "The usage event could not be stored", request_id: requestId }, { status: 500 });
  }
}

export async function GET() {
  try {
    const result = await env.DB.prepare(`
      SELECT u.id, u.external_event_id AS externalEventId, u.timestamp, p.slug AS project,
        p.name AS projectName, u.module, u.workflow, u.task, pr.slug AS provider,
        pr.name AS providerName, u.model_name AS model, u.environment,
        u.input_tokens AS inputTokens, u.cached_input_tokens AS cachedInputTokens,
        u.output_tokens AS outputTokens, u.reasoning_tokens AS reasoningTokens,
        u.tool_calls AS toolCalls, u.latency_ms AS latencyMs, u.retry_count AS retryCount,
        u.status, u.request_id AS requestId, u.trace_id AS traceId, u.prompt_version AS promptVersion,
        u.estimated_cost_usd_micros AS estimatedCostUsdMicros,
        u.estimated_cost_sek_micros AS estimatedCostSekMicros,
        u.calculation_status AS calculationStatus, u.rate_version_id AS rateVersionId,
        u.error_message AS errorMessage, u.metadata_json AS metadataJson, u.raw_usage_json AS rawUsageJson
      FROM usage_events u JOIN projects p ON p.id = u.project_id JOIN providers pr ON pr.id = u.provider_id
      ORDER BY u.timestamp DESC LIMIT 100
    `).all<Record<string, unknown>>();
    const events = result.results.map((row) => ({
      ...row,
      estimatedCostUsd: row.estimatedCostUsdMicros == null ? null : Number(row.estimatedCostUsdMicros) / 1_000_000,
      estimatedCostSek: row.estimatedCostSekMicros == null ? null : Number(row.estimatedCostSekMicros) / 1_000_000,
      confirmedCostUsd: null,
      sourceType: "estimated",
      duplicated: false,
      warnings: row.calculationStatus === "unresolved" ? ["No matching rate definition"] : [],
      metadata: JSON.parse(String(row.metadataJson ?? "{}")),
      rawUsage: JSON.parse(String(row.rawUsageJson ?? "{}")),
      rateLabel: null,
      rateEffectiveDate: null,
      rateSource: null,
    }));
    return NextResponse.json({ events });
  } catch {
    return NextResponse.json({ events: [] });
  }
}
