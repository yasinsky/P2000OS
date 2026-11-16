import { NextResponse } from "next/server";
import { backfillPageStructures, pendingPageStructureCount } from "@/lib/competitive-intelligence/page-structure-backfill";
import { requireAdminWorkspace } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

function adminDb() {
  try {
    return requireAdminWorkspace().db;
  } catch {
    return null;
  }
}

const forbidden = () => NextResponse.json({ error: "Only the admin can backfill page structure." }, { status: 403 });

/** How much evidence in the admin's workspace still has no derived page structure. */
export async function GET() {
  const db = adminDb();
  if (!db) return forbidden();
  return NextResponse.json({ pending: await pendingPageStructureCount(db) });
}

/**
 * Processes one small batch. Call again with `nextCursor` until `done` is true.
 * Body: { limit?: number, cursor?: string, dryRun?: boolean }.
 */
export async function POST(request: Request) {
  const db = adminDb();
  if (!db) return forbidden();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  return NextResponse.json(await backfillPageStructures(db, {
    limit: typeof body?.limit === "number" ? body.limit : undefined,
    cursor: typeof body?.cursor === "string" ? body.cursor : null,
    dryRun: body?.dryRun === true,
  }));
}
