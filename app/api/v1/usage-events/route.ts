import { env } from "cloudflare:workers";

export const dynamic = "force-dynamic";

type D1Result<T> = {
  results?: T[];
  meta?: { changes?: number };
};

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  run<T = unknown>(): Promise<D1Result<T>>;
};

type D1DatabaseLike = {
  prepare(query: string): D1Statement;
};

type RateCard = {
  version: string;
  input_per_million_usd: number;
  output_per_million_usd: number;
  cached_input_per_million_usd: number;
  per_request_usd: number;
};

type UsageEventInput = {
  event_id?: unknown;
  occurred_at?: unknown;
  module?: unknown;
  workflow?: unknown;
  task?: unknown;
  provider?: unknown;
  model?: unknown;
  environment?: unknown;
  input_tokens?: unknown;
  output_tokens?: unknown;
  cached_input_tokens?: unknown;
  tool_cost_usd?: unknown;
  reported_cost_usd?: unknown;
  confirmed_cost_usd?: unknown;
  success?: unknown;
  latency_ms?: unknown;
  fx_rate_usd_sek?: unknown;
  metadata?: unknown;
};

const requiredStrings = [
  "event_id",
  "module",
  "workflow",
  "task",
  "provider",
  "model",
] as const;

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function requiredString(input: UsageEventInput, key: (typeof requiredStrings)[number]) {
  const value = input[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validTimestamp(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
}

async function tokenMatches(provided: string, expected: string) {
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(providedHash);
  const right = new Uint8Array(expectedHash);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function authenticate(request: Request, expectedToken: string | undefined) {
  if (!expectedToken) return { ok: false, status: 503, message: "Ingestion token is not configured." };
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return { ok: false, status: 401, message: "A bearer token is required." };
  }
  const provided = authorization.slice(7).trim();
  const matches = provided.length > 0 && await tokenMatches(provided, expectedToken);
  return matches
    ? { ok: true, status: 200, message: "" }
    : { ok: false, status: 403, message: "The bearer token is invalid." };
}

function validate(input: UsageEventInput) {
  const missing = requiredStrings.filter((key) => !requiredString(input, key));
  const occurredAt = input.occurred_at === undefined
    ? new Date().toISOString()
    : validTimestamp(input.occurred_at);
  if (!occurredAt) {
    return { ok: false as const, error: "occurred_at must be a valid ISO 8601 timestamp." };
  }
  if (input.success !== undefined && typeof input.success !== "boolean") {
    return { ok: false as const, error: "success must be a boolean when provided." };
  }
  if (missing.length) {
    return {
      ok: false as const,
      error: `Missing required fields: ${missing.join(", ")}.`,
    };
  }
  return { ok: true as const, occurredAt: occurredAt as string };
}

async function ingestOne(db: D1DatabaseLike, input: UsageEventInput) {
  const validation = validate(input);
  if (!validation.ok) {
    return { event_id: input.event_id ?? null, status: "rejected", error: validation.error };
  }

  const eventId = requiredString(input, "event_id")!;
  const provider = requiredString(input, "provider")!.toLowerCase();
  const model = requiredString(input, "model")!.toLowerCase();
  const occurredAt = validation.occurredAt;
  const inputTokens = finiteNumber(input.input_tokens);
  const outputTokens = finiteNumber(input.output_tokens);
  const cachedInputTokens = finiteNumber(input.cached_input_tokens);
  const toolCostUsd = finiteNumber(input.tool_cost_usd);
  const providerReportedCostUsd =
    typeof input.reported_cost_usd === "number" && Number.isFinite(input.reported_cost_usd)
      ? input.reported_cost_usd
      : null;
  const confirmedCostUsd =
    typeof input.confirmed_cost_usd === "number" && Number.isFinite(input.confirmed_cost_usd)
      ? input.confirmed_cost_usd
      : null;

  const rate = await db
    .prepare(
      `SELECT version, input_per_million_usd, output_per_million_usd,
              cached_input_per_million_usd, per_request_usd
       FROM rate_cards
       WHERE lower(provider) = ?1
         AND lower(model) = ?2
         AND status IN ('active', 'scheduled')
         AND effective_from <= ?3
         AND (effective_to IS NULL OR effective_to > ?3)
       ORDER BY effective_from DESC
       LIMIT 1`,
    )
    .bind(provider, model, occurredAt)
    .first<RateCard>();

  let calculatedCostUsd: number | null = null;
  let costStatus = "unresolved";
  let unresolvedReason: string | null = null;
  let calculation: Record<string, unknown> | null = null;

  if (rate) {
    calculatedCostUsd =
      (inputTokens * rate.input_per_million_usd +
        outputTokens * rate.output_per_million_usd +
        cachedInputTokens * rate.cached_input_per_million_usd) /
        1_000_000 +
      rate.per_request_usd +
      toolCostUsd;
    calculatedCostUsd = Number(calculatedCostUsd.toFixed(8));
    costStatus = confirmedCostUsd !== null
      ? "confirmed"
      : providerReportedCostUsd !== null
        ? "provider_reported"
        : "estimated";
    calculation = {
      input_tokens: inputTokens,
      input_rate_per_million_usd: rate.input_per_million_usd,
      output_tokens: outputTokens,
      output_rate_per_million_usd: rate.output_per_million_usd,
      cached_input_tokens: cachedInputTokens,
      cached_input_rate_per_million_usd: rate.cached_input_per_million_usd,
      per_request_usd: rate.per_request_usd,
      tool_cost_usd: toolCostUsd,
      calculated_cost_usd: calculatedCostUsd,
    };
  } else if (confirmedCostUsd !== null || providerReportedCostUsd !== null) {
    costStatus = confirmedCostUsd !== null ? "confirmed" : "provider_reported";
    calculatedCostUsd = confirmedCostUsd ?? providerReportedCostUsd;
    calculation = { supplied_cost_usd: calculatedCostUsd };
  } else {
    unresolvedReason = `No effective rate found for ${provider}/${model} at ${occurredAt}.`;
  }

  const result = await db
    .prepare(
      `INSERT INTO usage_events (
        event_id, occurred_at, received_at, module, workflow, task, provider, model,
        environment, input_tokens, output_tokens, cached_input_tokens, tool_cost_usd,
        calculated_cost_usd, provider_reported_cost_usd, confirmed_cost_usd,
        cost_status, rate_version, fx_rate_usd_sek, calculation_json, success,
        latency_ms, unresolved_reason, metadata_json
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12,
        ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24
      )
      ON CONFLICT(event_id) DO NOTHING`,
    )
    .bind(
      eventId,
      occurredAt,
      new Date().toISOString(),
      requiredString(input, "module"),
      requiredString(input, "workflow"),
      requiredString(input, "task"),
      provider,
      model,
      typeof input.environment === "string" ? input.environment : "production",
      inputTokens,
      outputTokens,
      cachedInputTokens,
      toolCostUsd,
      calculatedCostUsd,
      providerReportedCostUsd,
      confirmedCostUsd,
      costStatus,
      rate?.version ?? null,
      finiteNumber(input.fx_rate_usd_sek) || null,
      calculation ? JSON.stringify(calculation) : null,
      typeof input.success === "boolean" ? input.success : null,
      finiteNumber(input.latency_ms) || null,
      unresolvedReason,
      input.metadata === undefined ? null : JSON.stringify(input.metadata),
    )
    .run();

  const duplicate = (result.meta?.changes ?? 0) === 0;
  return {
    event_id: eventId,
    status: duplicate ? "duplicate" : "accepted",
    cost_status: costStatus,
    calculated_cost_usd: calculatedCostUsd,
    rate_version: rate?.version ?? null,
    unresolved_reason: unresolvedReason,
  };
}

export async function GET() {
  return json({
    name: "AI Cost Lab usage-event ingestion",
    version: "v1",
    method: "POST",
    authentication: "Bearer token with usage:write scope",
    idempotency: "event_id",
    maximum_batch_size: 500,
    required: ["event_id", "module", "workflow", "task", "provider", "model"],
    recommended: ["occurred_at", "input_tokens", "output_tokens", "success"],
  });
}

export async function POST(request: Request) {
  const runtime = env as unknown as {
    DB?: D1DatabaseLike;
    AI_COST_LAB_INGEST_TOKEN?: string;
  };
  const auth = await authenticate(request, runtime.AI_COST_LAB_INGEST_TOKEN);
  if (!auth.ok) return json({ error: auth.message }, auth.status);
  if (!runtime.DB) return json({ error: "The usage store is unavailable." }, 503);
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return json({ error: "Content-Type must be application/json." }, 415);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "The request body is not valid JSON." }, 400);
  }
  const inputs = Array.isArray(body) ? body : [body];
  if (!inputs.length || inputs.length > 500) {
    return json({ error: "Send between 1 and 500 usage events per request." }, 400);
  }
  if (inputs.some((input) => !input || typeof input !== "object" || Array.isArray(input))) {
    return json({ error: "Each usage event must be a JSON object." }, 400);
  }

  const results = [];
  for (const input of inputs as UsageEventInput[]) {
    results.push(await ingestOne(runtime.DB, input));
  }
  const accepted = results.filter((result) => result.status === "accepted").length;
  const rejected = results.filter((result) => result.status === "rejected").length;
  const duplicates = results.filter((result) => result.status === "duplicate").length;
  const unresolved = results.filter((result) => result.cost_status === "unresolved").length;
  return json(
    { accepted, rejected, duplicates, unresolved, results },
    rejected === results.length ? 422 : 202,
  );
}
