import { workspaceDb } from "../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { isValidIngestionKey } from "../../../../lib/api-auth";
import { D1UsageRepository } from "../../../../lib/d1-usage-repository";
import { ingestUsageEvent } from "../../../../lib/ingestion-service";
import { measureOperation } from "../../../../lib/monitoring";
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

async function postUsageEventResponse(request: Request) {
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
    const result = await ingestUsageEvent(
      parsed.data,
      new D1UsageRepository(workspaceDb()),
    );
    console.info(JSON.stringify({ requestId, traceId: parsed.data.trace_id, route: "/api/v1/usage-events", provider: parsed.data.provider, model: parsed.data.model, workflow: parsed.data.workflow, status: "stored" }));
    return NextResponse.json({ event_id: result.id, calculation_status: result.calculationStatus, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201 });
  } catch (error) {
    console.error(JSON.stringify({ requestId, traceId: parsed.data.trace_id, route: "/api/v1/usage-events", provider: parsed.data.provider, model: parsed.data.model, workflow: parsed.data.workflow, status: "failed", errorCode: "INGESTION_FAILED", message: error instanceof Error ? error.message : "Unknown error" }));
    return NextResponse.json({ error: "The usage event could not be stored", request_id: requestId }, { status: 500 });
  }
}

export function POST(request: Request) {
  return measureOperation(
    "endpoint",
    "POST /api/v1/usage-events",
    () => postUsageEventResponse(request),
  );
}

async function getUsageEventsResponse() {
  try {
    const { getUsageEvents } = await import("../../../../lib/cost-lab-data");
    const events = await getUsageEvents();
    return NextResponse.json({ events });
  } catch (error) {
    return NextResponse.json({ error: "Cost Lab data is unavailable", detail: error instanceof Error ? error.message : "Unknown database error" }, { status: 503 });
  }
}

export function GET() {
  return measureOperation("endpoint", "GET /api/v1/usage-events", getUsageEventsResponse);
}
