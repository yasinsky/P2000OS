import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerAiQuotaAdvisor } from "@/lib/ai-routing/service";
import { isValidIngestionKey } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

const decisionSchema = z.discriminatedUnion("decision", [
  z.object({
    scopeType: z.enum(["framework", "task_kind"]),
    decision: z.literal("accept"),
  }),
  z.object({
    scopeType: z.enum(["framework", "task_kind"]),
    decision: z.literal("dismiss"),
  }),
  z.object({
    scopeType: z.enum(["framework", "task_kind"]),
    decision: z.literal("custom"),
    customAmountUsd: z.number().positive().max(1_000_000),
  }),
]);

function authorized(request: Request) {
  const configuredKey = process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;
  const suppliedKey = request.headers.get("x-api-key")
    ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configuredKey, suppliedKey);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ scopeId: string }> },
) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid quota decision", details: parsed.error.flatten() },
      { status: 422 },
    );
  }
  const { scopeId } = await context.params;
  try {
    const scope = await getServerAiQuotaAdvisor().recordDecision(
      parsed.data.scopeType,
      scopeId,
      parsed.data.decision,
      parsed.data.decision === "custom" ? parsed.data.customAmountUsd : undefined,
    );
    return NextResponse.json({ scope });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Quota decision could not be stored" },
      { status: 409 },
    );
  }
}
