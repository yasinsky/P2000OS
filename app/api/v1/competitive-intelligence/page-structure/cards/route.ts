import { NextResponse } from "next/server";
import { D1PageCardRepository } from "@/lib/competitive-intelligence/page-card-repository";
import { writePageCards } from "@/lib/competitive-intelligence/page-card-ai";
import { D1PageStructureRepository } from "@/lib/competitive-intelligence/page-structure-repository";
import { requireAdminWorkspace } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

function adminDb() {
  try {
    return requireAdminWorkspace().db;
  } catch {
    return null;
  }
}

const forbidden = () => NextResponse.json({ error: "Only the admin can manage page cards." }, { status: 403 });

/** Card counts and spend, plus the most recent cards (`?limit=`, default 10). */
export async function GET(request: Request) {
  const db = adminDb();
  if (!db) return forbidden();
  const cards = new D1PageCardRepository(db);
  const limit = Number(new URL(request.url).searchParams.get("limit") ?? 10);
  return NextResponse.json({ stats: await cards.stats(), cards: await cards.list(Number.isFinite(limit) ? limit : 10) });
}

/**
 * Writes cards for the next pages that have none: { "limit": 3 } (max 10 per call, one model call
 * each unless the page's content is unchanged). { "retryRejected": true } first clears rejected cards.
 */
export async function POST(request: Request) {
  const db = adminDb();
  if (!db) return forbidden();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const cards = new D1PageCardRepository(db);
  const cleared = body?.retryRejected === true ? await cards.clearRejected() : 0;
  const run = await writePageCards({
    cards,
    structures: new D1PageStructureRepository(db),
    limit: typeof body?.limit === "number" ? Math.min(10, Math.max(1, Math.floor(body.limit))) : 3,
    operationId: crypto.randomUUID(),
    // Loaded lazily: the router pulls in every provider adapter.
    router: () => import("@/lib/ai-routing/service").then((module) => module.getServerAiRouter() ?? null).catch(() => null),
  });
  return NextResponse.json({ cleared, run, stats: await cards.stats() });
}
