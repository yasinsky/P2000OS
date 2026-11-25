import { NextResponse } from "next/server";
import { backfillGeo, pendingGeoCount, type GeoBackfillSubject } from "@/lib/competitive-intelligence/geo-backfill";
import { requireAdminWorkspace } from "@/lib/workspace/server";

export const dynamic = "force-dynamic";

function adminDb() {
  try {
    return requireAdminWorkspace().db;
  } catch {
    return null;
  }
}

const forbidden = () => NextResponse.json({ error: "Only the admin can backfill geo and language." }, { status: 403 });
const parseSubject = (value: unknown): GeoBackfillSubject | null => (value === "evidence" || value === "signal" ? value : null);

/** How much evidence and how many signals still have no geo pass at the current ladder version. */
export async function GET() {
  const db = adminDb();
  if (!db) return forbidden();
  return NextResponse.json({ evidence: await pendingGeoCount(db, "evidence"), signal: await pendingGeoCount(db, "signal") });
}

/**
 * Processes one small batch. Call again with `nextCursor` until `done` is true, first for
 * `subject: "evidence"`, then for `"signal"` (signals inherit what their evidence pages carry).
 * Body: { subject: "evidence" | "signal", limit?: number, cursor?: string, dryRun?: boolean }.
 */
export async function POST(request: Request) {
  const db = adminDb();
  if (!db) return forbidden();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const subject = parseSubject(body?.subject);
  if (!subject) return NextResponse.json({ error: 'subject must be "evidence" or "signal".' }, { status: 400 });
  return NextResponse.json(await backfillGeo(db, {
    subject,
    limit: typeof body?.limit === "number" ? body.limit : undefined,
    cursor: typeof body?.cursor === "string" ? body.cursor : null,
    dryRun: body?.dryRun === true,
  }));
}
