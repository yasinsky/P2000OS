import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { parseOrigin } from "@/lib/competitive-intelligence/discovery/server";
import { companiesNeedingReleaseNotes, proposeReleaseNotesFor } from "@/lib/competitive-intelligence/discovery/release-notes-wiring";

export const dynamic = "force-dynamic";
const BATCH_LIMIT = 5;

/**
 * Starts the lane for up to five companies that have no release notes and no decision yet.
 * Call again for the rest: `remaining` says how many are left.
 */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request).catch(() => ({} as Record<string, unknown>));
    const ids = await companiesNeedingReleaseNotes(BATCH_LIMIT + 1);
    const batch = ids.slice(0, BATCH_LIMIT);
    const results: Array<{ companyId: string; found: number } | { companyId: string; error: string }> = [];
    for (const companyId of batch) {
      try {
        const { candidates } = await proposeReleaseNotesFor(companyId, { origin: parseOrigin(body.origin) });
        results.push({ companyId, found: candidates.length });
      } catch (error) {
        results.push({ companyId, error: error instanceof Error ? error.message : "The search failed." });
      }
    }
    return NextResponse.json({ results, remaining: Math.max(0, ids.length - batch.length) });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
