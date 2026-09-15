import { NextResponse } from "next/server";
import { getServerAiQuotaAdvisor } from "@/lib/ai-routing/service";
import { isValidIngestionKey } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configuredKey = process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;
  const suppliedKey = request.headers.get("x-api-key")
    ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configuredKey, suppliedKey);
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ scopes: await getServerAiQuotaAdvisor().listScopes() });
  } catch (error) {
    console.error(JSON.stringify({
      component: "ai_quota_advisor",
      route: "/api/v1/ai/quotas",
      status: "failed",
      message: error instanceof Error ? error.message : "Unknown error",
    }));
    return NextResponse.json({ error: "AI quota scopes could not be loaded" }, { status: 500 });
  }
}
