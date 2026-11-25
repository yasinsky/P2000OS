import { NextResponse } from "next/server";
import { backfillEvidenceDates } from "@/lib/competitive-intelligence/evidence-dates";
import { requireAdminWorkspace } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

/** Checks stored pages for a publication date, one small batch per call. Body: { limit?: number, cursor?: string }. Call again with nextCursor until done. */
export async function POST(request: Request) {
  let db: D1Database;
  try {
    db = requireAdminWorkspace().db;
  } catch {
    return NextResponse.json({ error: "Only the admin can backfill dates." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  return NextResponse.json(await backfillEvidenceDates(db, {
    limit: typeof body?.limit === "number" ? body.limit : undefined,
    cursor: typeof body?.cursor === "string" ? body.cursor : null,
  }));
}
