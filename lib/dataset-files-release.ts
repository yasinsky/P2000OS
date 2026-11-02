import { sha256 } from "./competitive-intelligence/content";
import { parseManifest, planReleaseNoteImport, type ManifestBaseline, type ReleaseNoteEntry } from "./competitive-intelligence/doc-discovery/release-notes-import";
import { getCiRepository } from "./competitive-intelligence/repository";
import { CiValidationError } from "./competitive-intelligence/types";
import type { ReleaseDraft } from "./dataset-files";

// Release-notes entries keep their evidence behaviour: immutable `release notes` evidence deduplicated by
// content_hash; with a manifest only new or changed entries are added (as a new version when the entry is known).

export function readManifest(text: string | null | undefined): ManifestBaseline | undefined {
  if (!text?.trim()) return undefined;
  const parsed = parseManifest(text);
  if (!parsed.ok) throw new CiValidationError(parsed.error, "MANIFEST_INVALID", 400);
  return parsed.baseline;
}

/** Whether a converted entry still needs adding: already stored, or unchanged since the manifest. */
export async function classifyRelease(
  release: ReleaseDraft, companyId: string | null, baseline: ManifestBaseline | undefined,
): Promise<{ status: "new" | "new_version" } | { status: "skipped"; reason: string }> {
  const stored = await getCiRepository().listReleaseNoteEntries(companyId);
  const existingHashes = new Set(stored.map((row) => row.hash).filter((hash): hash is string => Boolean(hash)));
  if (existingHashes.has(release.contentHash)) return { status: "skipped", reason: "already stored (same content_hash)" };
  const known = baseline?.entries.get(release.entryId);
  if (known && known.contentHash === release.contentHash && known.lastEdited === release.lastEdited) return { status: "skipped", reason: "unchanged since the manifest" };
  return { status: known || stored.some((row) => row.entryId === release.entryId) ? "new_version" : "new" };
}

export type ReleaseEvidenceInput = {
  companyId: string;
  entry: Pick<ReleaseNoteEntry, "id" | "sourceUrl" | "title" | "body" | "published" | "contentHash" | "lastEdited" | "vendor" | "product" | "fileName"> & { type?: string };
  extraMetadata?: Record<string, unknown>;
  evidenceId?: string;
  /** A person's version-chain choice (incoming supersedes a specific older document); the entry's own prior version wins. */
  supersedes?: { id: string; versionNumber: number } | null;
};

/** Inserts one release-notes entry as immutable evidence, chained to its previous version when there is one. */
export async function storeReleaseEntry(input: ReleaseEvidenceInput): Promise<string> {
  const repository = getCiRepository();
  const stored = await repository.listReleaseNoteEntries(input.companyId);
  const previous = stored.filter((row) => row.entryId === input.entry.id).at(-1);
  const chain = previous ? { id: previous.id, versionNumber: previous.versionNumber } : input.supersedes ?? null;
  const { entry } = input;
  const id = input.evidenceId ?? crypto.randomUUID();
  await repository.insertEvidence({
    id, companyId: input.companyId, sourceId: null, versionNumber: chain ? chain.versionNumber + 1 : 1, previousEvidenceId: chain?.id ?? null, duplicateOfId: null,
    originalUrl: entry.sourceUrl, canonicalUrl: entry.sourceUrl, title: entry.title, author: null, language: null, mediaType: "text/markdown",
    publishedAt: entry.published, retrievedAt: new Date().toISOString(), originalContent: entry.body, normalizedContent: entry.body,
    originalHash: await sha256(entry.body), normalizedHash: await sha256(entry.body),
    metadata: { importKind: "release_notes_file", sourceClass: "release_notes", entryId: entry.id, contentHash: entry.contentHash, lastEdited: entry.lastEdited, vendor: entry.vendor, product: entry.product, fileName: entry.fileName, ...(entry.type ? { releaseType: entry.type } : {}), ...input.extraMetadata },
  });
  return id;
}

export { planReleaseNoteImport };
