import { NextResponse } from "next/server";
import { env } from "cloudflare:workers";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { sha256 } from "@/lib/competitive-intelligence/content";
import { DocDiscoveryError } from "@/lib/competitive-intelligence/doc-discovery/domain";
import { parseManifest, planReleaseNoteImport } from "@/lib/competitive-intelligence/doc-discovery/release-notes-import";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

/**
 * Imports captured release-notes Markdown as immutable `release notes` evidence, deduplicated by
 * content_hash. With a manifest, only new or changed entries become (new-version) evidence.
 * Event hints are returned for review; nothing is written as an event here (review-first, D6).
 */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const companyId = String(body.companyId ?? "");
    if (!companyId || !(await getCiRepository().getCompany(companyId))) throw new DocDiscoveryError("Company not found.", "COMPANY_NOT_FOUND", 404);
    const files = (Array.isArray(body.files) ? body.files : []).map((file) => ({ fileName: String((file as { fileName?: unknown }).fileName ?? "file.md"), text: String((file as { text?: unknown }).text ?? "") }));
    if (!files.length) throw new DocDiscoveryError("Add at least one release-notes file.", "NO_FILES");
    let baseline;
    if (typeof body.manifest === "string" && body.manifest.trim()) {
      const parsed = parseManifest(body.manifest);
      if (!parsed.ok) throw new DocDiscoveryError(parsed.error, "MANIFEST_INVALID");
      baseline = parsed.baseline;
    }
    const { results } = await env.DB.prepare("SELECT json_extract(metadata_json, '$.contentHash') AS hash, json_extract(metadata_json, '$.entryId') AS entryId, id, version_number FROM ci_evidence WHERE company_id = ? AND json_extract(metadata_json, '$.importKind') = 'release_notes_file'").bind(companyId).all<{ hash: string | null; entryId: string | null; id: string; version_number: number }>();
    const plan = planReleaseNoteImport(files, { existingHashes: new Set(results.map((row) => row.hash).filter((hash): hash is string => Boolean(hash))), baseline });
    const repository = getCiRepository();
    const latestByEntry = new Map(results.filter((row) => row.entryId).map((row) => [row.entryId!, row]));
    const created: string[] = [];
    for (const entry of [...plan.create, ...plan.newVersions]) {
      const previous = latestByEntry.get(entry.id);
      const id = crypto.randomUUID();
      await repository.insertEvidence({
        id, companyId, sourceId: null, versionNumber: previous ? previous.version_number + 1 : 1, previousEvidenceId: previous?.id ?? null, duplicateOfId: null,
        originalUrl: entry.sourceUrl, canonicalUrl: entry.sourceUrl, title: entry.title, author: null, language: null, mediaType: "text/markdown",
        publishedAt: entry.published, retrievedAt: new Date().toISOString(), originalContent: entry.body, normalizedContent: entry.body,
        originalHash: await sha256(entry.body), normalizedHash: await sha256(entry.body),
        metadata: { importKind: "release_notes_file", sourceClass: "release_notes", entryId: entry.id, contentHash: entry.contentHash, lastEdited: entry.lastEdited, vendor: entry.vendor, product: entry.product, fileName: entry.fileName },
      });
      created.push(id);
    }
    return NextResponse.json({ created: created.length, duplicates: plan.duplicates.length, newVersions: plan.newVersions.length, malformed: plan.malformed, eventHints: plan.eventHints });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
