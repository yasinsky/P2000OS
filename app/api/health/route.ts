import { workspaceDb } from "../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { getAiRouterHealth } from "@/lib/ai-routing/service";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import {
  getCostLabTelemetryStatus,
  type CostLabTelemetryStatus,
} from "@/lib/cost-lab-telemetry-status";
import { measureOperation } from "@/lib/monitoring";

export const dynamic = "force-dynamic";

async function getHealthResponse() {
  const checkedAt = new Date().toISOString();
  let database: "operational" | "degraded" = "operational";
  let databaseLatencyMs: number | null = null;
  let latestSuccessfulIngestion: string | null = null;
  let latestFailedIngestion: string | null = null;
  let exchangeRate: Record<string, unknown> | null = null;
  let rateInventory: Record<string, unknown> = { active: 0, manual: 0, stale: 0 };
  let costLabTelemetry: CostLabTelemetryStatus | {
    status: "degraded";
    internal_sink: "degraded";
    note: string;
  } = {
    status: "degraded",
    internal_sink: "degraded",
    note: "Telemetry status has not been checked.",
  };
  let competitiveIntelligence: Record<string, unknown> = {
    status: "degraded",
    configured_sources: 0,
    last_successful_check: null,
    unresolved_processing: 0,
  };
  try {
    const startedAt = Date.now();
    await workspaceDb().prepare("SELECT 1 AS ok").first();
    databaseLatencyMs = Date.now() - startedAt;
    const [success, failure, exchange, rates, telemetry] = await Promise.all([
      workspaceDb().prepare("SELECT MAX(received_at) AS value FROM usage_events WHERE status = 'success'").first<{ value: string | null }>(),
      workspaceDb().prepare("SELECT MAX(received_at) AS value FROM usage_events WHERE status = 'failed'").first<{ value: string | null }>(),
      workspaceDb().prepare("SELECT rate_millionths, effective_date, source, imported_at FROM exchange_rates WHERE base_currency = 'USD' AND quote_currency = 'SEK' ORDER BY effective_date DESC LIMIT 1").first<{ rate_millionths: number; effective_date: string; source: string; imported_at: string }>(),
      workspaceDb().prepare("SELECT COUNT(*) AS active, SUM(CASE WHEN source_type = 'manual' THEN 1 ELSE 0 END) AS manual, SUM(CASE WHEN julianday('now') - julianday(last_verified_at) > 7 THEN 1 ELSE 0 END) AS stale FROM rate_versions WHERE status = 'active'").first<{ active: number; manual: number; stale: number }>(),
      getCostLabTelemetryStatus(workspaceDb()),
    ]);
    latestSuccessfulIngestion = success?.value ?? null;
    latestFailedIngestion = failure?.value ?? null;
    exchangeRate = exchange ? {
      rate: exchange.rate_millionths / 1_000_000,
      effective_date: exchange.effective_date,
      source: exchange.source,
      imported_at: exchange.imported_at,
    } : null;
    rateInventory = rates ?? rateInventory;
    costLabTelemetry = telemetry;
    const repository = getCiRepository();
    const [competitive, operations, issueCounts] = await Promise.all([
      repository.getHealth(),
      repository.listOperations({ active: true }),
      repository.getIssueCounts(),
    ]);
    competitiveIntelligence = {
      status: "operational",
      configured_sources: competitive.configuredSources,
      last_successful_check: competitive.lastSuccessfulCheck,
      unresolved_processing: competitive.unresolvedProcessing,
      active_operations: operations.length,
      current_issue_counts: issueCounts,
      monitoring: "on_demand",
      execution_model: "request_owned",
      operation_endpoint: "/api/v1/competitive-intelligence/operations?state=active",
      issue_endpoint: "/api/v1/competitive-intelligence/issues",
      scheduler_endpoint: "/api/v1/competitive-intelligence/scans/due",
    };
  } catch (error) {
    database = "degraded";
    costLabTelemetry = {
      status: "degraded",
      internal_sink: "degraded",
      note:
        error instanceof Error
          ? error.message
          : "Cost Lab telemetry status is unavailable.",
    };
  }

  const aiReasoningRouter = await getAiRouterHealth();
  const components = {
    database: { status: database, latency_ms: databaseLatencyMs },
    ingestion_api: {
      status:
        database === "operational" && Boolean(process.env.INGESTION_API_KEY)
          ? "ready"
          : database === "operational"
            ? "not_configured"
            : "degraded",
      authentication_configured: Boolean(process.env.INGESTION_API_KEY),
      database_reachable: database === "operational",
      latest_success: latestSuccessfulIngestion,
      latest_failure: latestFailedIngestion,
      purpose: "Authenticated ingestion for external producers",
    },
    cost_lab_telemetry: costLabTelemetry,
    ai_reasoning_router: aiReasoningRouter,
    exchange_rates: { status: exchangeRate ? "operational" : "not_configured", latest: exchangeRate },
    provider_rates: { status: Number(rateInventory.active) ? "operational" : "not_configured", ...rateInventory },
    competitive_intelligence: competitiveIntelligence,
    background_jobs: { status: "not_configured", note: "Competitive Intelligence writes durable operation progress, but work remains owned by the initiating request. A protected due-scan endpoint exists; no queue, workflow, or scheduled trigger is configured." },
  };
  const overall =
    database === "degraded" || costLabTelemetry.status === "degraded"
      ? "degraded"
      : "operational";
  return NextResponse.json({ service: "pmm-os", status: overall, checked_at: checkedAt, components });
}

export function GET() {
  return measureOperation("endpoint", "GET /api/health", getHealthResponse);
}
