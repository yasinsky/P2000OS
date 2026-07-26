import { NextResponse } from "next/server";
import { z } from "zod";
import { isValidIngestionKey } from "@/lib/api-auth";
import { getServerAiRouter } from "@/lib/ai-routing/service";

const feedbackSchema = z.object({
  feedbackToken: z.string().min(10),
  moduleId: z.string().min(1).max(120),
  outcome: z.enum([
    "accepted",
    "accepted_with_edits",
    "rejected",
    "superseded",
    "not_reviewed",
  ]),
  scores: z
    .object({
      correctness: z.number().min(1).max(5).optional(),
      completeness: z.number().min(1).max(5).optional(),
      usefulness: z.number().min(1).max(5).optional(),
      formatCompliance: z.number().min(1).max(5).optional(),
    })
    .optional(),
  reasonCodes: z
    .array(
      z.enum([
        "factually_incorrect",
        "unsupported_claims",
        "missed_key_signal",
        "poor_prioritization",
        "too_verbose",
        "too_shallow",
        "wrong_format",
        "schema_failure",
        "duplicative",
        "not_actionable",
        "tone_mismatch",
        "other",
      ]),
    )
    .max(20)
    .optional(),
  editedOutputProvided: z.boolean().optional(),
  editDistanceEstimate: z.number().nonnegative().optional(),
  comments: z.string().max(1_000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

function authorized(request: Request) {
  const configuredKey =
    process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;
  const suppliedKey =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return isValidIngestionKey(configuredKey, suppliedKey);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> },
) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { taskId } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const parsed = feedbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid task feedback", details: parsed.error.flatten() },
      { status: 422 },
    );
  }
  try {
    await getServerAiRouter().submitFeedback({ taskId, ...parsed.data });
    return NextResponse.json({ accepted: true }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Feedback could not be stored";
    return NextResponse.json(
      { error: message.includes("token") ? "Invalid feedback token" : "Feedback could not be stored" },
      { status: message.includes("token") ? 403 : 500 },
    );
  }
}
