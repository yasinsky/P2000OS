import { NextResponse } from "next/server";
import { isValidIngestionKey } from "@/lib/api-auth";
import { getServerAiRouter } from "@/lib/ai-routing/service";

function authorized(request: Request) {
  const configuredKey =
    process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;
  const suppliedKey =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configuredKey, suppliedKey);
}

export async function GET(
  request: Request,
  context: { params: Promise<{ taskId: string }> },
) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { taskId } = await context.params;
  try {
    const record = await getServerAiRouter().explainRouting(taskId);
    if (!record) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    return NextResponse.json(record);
  } catch {
    return NextResponse.json(
      { error: "Routing evidence could not be loaded" },
      { status: 500 },
    );
  }
}
