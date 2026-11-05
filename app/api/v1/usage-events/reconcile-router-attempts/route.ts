import { workspaceDb } from "../../../../../lib/workspace/server";
import { NextResponse } from "next/server";
import { isValidIngestionKey } from "../../../../../lib/api-auth";
import { reconcileRouterAttempts } from "../../../../../lib/ai-telemetry/reconcile-router-attempts";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const configuredKey = process.env.INGESTION_API_KEY;
  const suppliedKey =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!isValidIngestionKey(configuredKey, suppliedKey)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await reconcileRouterAttempts(workspaceDb());
    return NextResponse.json(result);
  } catch (error) {
    console.error(
      JSON.stringify({
        component: "cost_lab_telemetry",
        operation: "router_attempt_reconciliation",
        status: "failed",
        errorCode: "RECONCILIATION_FAILED",
        message: error instanceof Error ? error.message : "Unknown error",
      }),
    );
    return NextResponse.json(
      { error: "Router-attempt reconciliation failed" },
      { status: 500 },
    );
  }
}
