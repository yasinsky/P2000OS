import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerAiQuotaAdvisor } from "@/lib/ai-routing/service";

export const dynamic = "force-dynamic";

// This same-origin UI route inherits the app's Cloudflare Access boundary. The
// public v1 sibling remains API-key authenticated for machine clients.
const decisionSchema = z.discriminatedUnion("decision", [
  z.object({ scopeType: z.enum(["framework", "task_kind"]), decision: z.literal("accept") }),
  z.object({ scopeType: z.enum(["framework", "task_kind"]), decision: z.literal("dismiss") }),
  z.object({
    scopeType: z.enum(["framework", "task_kind"]),
    decision: z.literal("custom"),
    customAmountUsd: z.number().positive().max(1_000_000),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ scopeId: string }> },
) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Cross-origin quota updates are not allowed" }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid quota decision" }, { status: 422 });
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
