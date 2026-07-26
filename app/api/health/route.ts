import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import { getAiRouterHealth } from "@/lib/ai-routing/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const checkedAt = new Date().toISOString();
  let database: "operational" | "degraded" = "operational";
  let latestSuccessfulIngestion: string | null = null;
  let latestFailedIngestion: string | null = null;
  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    latestSuccessfulIngestion = (await env.DB.prepare("SELECT MAX(received_at) AS value FROM usage_events WHERE status = 'success'").first<{ value: string | null }>())?.value ?? null;
    latestFailedIngestion = (await env.DB.prepare("SELECT MAX(received_at) AS value FROM usage_events WHERE status = 'failed'").first<{ value: string | null }>())?.value ?? null;
  } catch {
    database = "degraded";
  }

  const aiReasoningRouter = await getAiRouterHealth();
  const components = {
    database: { status: database },
    ingestion_api: { status: database === "operational" ? "operational" : "degraded", latest_success: latestSuccessfulIngestion, latest_failure: latestFailedIngestion },
    ai_reasoning_router: aiReasoningRouter,
    exchange_rates: { status: "operational", last_update: "2026-07-16T08:00:00Z" },
    background_jobs: { status: "operational", note: "No scheduled jobs required for MVP" },
    provider_imports: { status: "degraded", note: "Manual rates are active; automated imports are not enabled" },
  };
  const overall = Object.values(components).some((component) => component.status === "degraded") ? "degraded" : "operational";
  return NextResponse.json({ status: overall, checked_at: checkedAt, components });
}
