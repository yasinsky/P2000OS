import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { DocDiscoveryError } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { planReleaseNoteImport, readManifest, storeReleaseEntry } from "@/lib/dataset-files-release";

export const dynamic = "force-dynamic";

/**
 * Imports captured release-notes Markdown as immutable `release notes` evidence, deduplicated by
 * content_hash. With a manifest, only new or changed entries become (new-version) evidence.
 * Event hints are returned for review; nothing is written as an event here (review-first, D6).
 * The Dataset upload flow stores single reviewed entries through the same helpers.
 */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const companyId = String(body.companyId ?? "");
    if (!companyId || !(await getCiRepository().getCompany(companyId))) throw new DocDiscoveryError("Company not found.", "COMPANY_NOT_FOUND", 404);
    const files = (Array.isArray(body.files) ? body.files : []).map((file) => ({ fileName: String((file as { fileName?: unknown }).fileName ?? "file.md"), text: String((file as { text?: unknown }).text ?? "") }));
    if (!files.length) throw new DocDiscoveryError("Add at least one release-notes file.", "NO_FILES");
    let baseline;
    try {
      baseline = typeof body.manifest === "string" ? readManifest(body.manifest) : undefined;
    } catch (error) {
      if (error instanceof CiValidationError) throw new DocDiscoveryError(error.message, "MANIFEST_INVALID");
      throw error;
    }
    const stored = await getCiRepository().listReleaseNoteEntries(companyId);
    const plan = planReleaseNoteImport(files, { existingHashes: new Set(stored.map((row) => row.hash).filter((hash): hash is string => Boolean(hash))), baseline });
    let created = 0;
    for (const entry of [...plan.create, ...plan.newVersions]) {
      await storeReleaseEntry({ companyId, entry });
      created += 1;
    }
    return NextResponse.json({ created, duplicates: plan.duplicates.length, newVersions: plan.newVersions.length, malformed: plan.malformed, eventHints: plan.eventHints });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
