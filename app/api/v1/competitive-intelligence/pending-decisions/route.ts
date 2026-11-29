import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { openCapturedEmailCount, pendingRegulationNameCount } from "@/lib/competitive-intelligence/pending-counts";
import { listImportableEmails } from "@/lib/dataset-files-import";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

// Counts of decisions that live outside the operations queue. Partners is null when the read failed.
export async function GET() {
  try {
    const repository = getCiRepository();
    // Each count stands alone: one failed read is null ("unavailable"), never zero.
    const [partners, regulationNames, capturedEmails] = await Promise.all([
      repository.entities.proposedPartnerCounts().catch(() => null),
      pendingRegulationNameCount(repository).catch(() => null),
      listImportableEmails().then(openCapturedEmailCount).catch(() => null),
    ]);
    return NextResponse.json({ partners, regulationNames, capturedEmails });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
