import { NextResponse } from "next/server";
import { D1PageTemplateRepository } from "@/lib/competitive-intelligence/page-template-repository";
import { settleUncertainTemplates } from "@/lib/competitive-intelligence/page-type-ai";
import { requireAdminWorkspace } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

function adminDb() {
  try {
    return requireAdminWorkspace().db;
  } catch {
    return null;
  }
}

const forbidden = () => NextResponse.json({ error: "Only the admin can manage page templates." }, { status: 403 });

/** Templates with their type, source and how many pages use them. */
export async function GET() {
  const db = adminDb();
  if (!db) return forbidden();
  return NextResponse.json({ templates: await new D1PageTemplateRepository(db).list({ limit: 100 }) });
}

/**
 * One step of page-type classification for the admin's workspace.
 * 1. Pages recorded before page types existed get the deterministic type (free).
 * 2. With { "ai": true }, up to `limit` templates the heuristic was unsure about are settled by a model,
 *    once per template (default 5, max 25).
 */
export async function POST(request: Request) {
  const db = adminDb();
  if (!db) return forbidden();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const templates = new D1PageTemplateRepository(db);
  const heuristic = await templates.classifyStored(100, new Date().toISOString());
  const limit = typeof body?.limit === "number" ? Math.min(25, Math.max(1, Math.floor(body.limit))) : 5;
  const ai = body?.ai === true
    ? await settleUncertainTemplates({
      templates,
      limit,
      operationId: crypto.randomUUID(),
      // Loaded lazily: the router pulls in every provider adapter.
      router: () => import("@/lib/ai-routing/service").then((module) => module.getServerAiRouter() ?? null).catch(() => null),
    })
    : null;
  return NextResponse.json({ heuristic, ai });
}
