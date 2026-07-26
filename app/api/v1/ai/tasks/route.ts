import { NextResponse } from "next/server";
import { isValidIngestionKey } from "@/lib/api-auth";
import type { AiTaskRequest } from "@/lib/ai-routing/contracts";
import { getServerAiRouter } from "@/lib/ai-routing/service";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configuredKey =
    process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;
  const suppliedKey =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configuredKey, suppliedKey);
}

export async function POST(request: Request) {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized", request_id: requestId },
      { status: 401 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON", request_id: requestId },
      { status: 400 },
    );
  }
  try {
    const result = await getServerAiRouter().execute(body as AiTaskRequest);
    return NextResponse.json(result, {
      status: result.status === "rejected" ? 422 : 200,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        requestId,
        route: "/api/v1/ai/tasks",
        component: "ai_reasoning_router",
        status: "failed",
        errorCode: "AI_ROUTER_EXECUTION_FAILED",
        message: error instanceof Error ? error.message : "Unknown error",
      }),
    );
    return NextResponse.json(
      { error: "The AI task could not be executed", request_id: requestId },
      { status: 500 },
    );
  }
}
