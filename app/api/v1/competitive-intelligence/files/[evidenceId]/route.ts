import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { deleteOriginal } from "@/lib/file-assets";

export const dynamic = "force-dynamic";

// GET: the three preview tabs for one file (Markdown, Source, Metadata).
export async function GET(_request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const evidence = await getCiRepository().getEvidence(evidenceId);
    if (!evidence) throw new CiValidationError("The file could not be found.", "EVIDENCE_NOT_FOUND", 404);
    const metadata = (evidence.metadata ?? {}) as { file?: { name?: string; type?: string; pages?: number; sender?: string | null; sourceHtml?: string | null; asset?: { key?: string; size: number; contentType: string; name: string } | null }; acquisition?: string };
    return NextResponse.json({
      id: evidence.id,
      title: evidence.title,
      markdown: evidence.normalizedContent,
      sourceHtml: metadata.file?.sourceHtml ?? null,
      originalUrl: evidence.originalUrl,
      asset: metadata.file?.asset ? { size: metadata.file.asset.size, contentType: metadata.file.asset.contentType, name: metadata.file.asset.name } : null,
      metadata: {
        originalName: metadata.file?.name ?? null,
        company: evidence.companyName,
        type: metadata.file?.type ?? (metadata.acquisition === "email_intelligence_extraction" ? "eml" : "web"),
        date: evidence.publishedAt ?? evidence.retrievedAt.slice(0, 10),
        pages: metadata.file?.pages ?? 1,
        sender: metadata.file?.sender ?? null,
        categories: evidence.categories,
        retrievedAt: evidence.retrievedAt,
      },
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// DELETE: permanently delete a file. Only archived files can be deleted.
export async function DELETE(_request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const repository = getCiRepository();
    const assetKey = ((await repository.getEvidence(evidenceId))?.metadata as { file?: { asset?: { key?: string } | null } } | undefined)?.file?.asset?.key;
    if (!(await repository.deleteArchivedEvidence(evidenceId))) {
      throw new CiValidationError("Only archived files can be permanently deleted.", "EVIDENCE_NOT_ARCHIVED", 409);
    }
    // Objects are content-addressed, so the same upload may back several files; remove it with the last one.
    if (assetKey && !(await repository.isAssetReferenced(assetKey))) await deleteOriginal(assetKey).catch(() => undefined);
    return NextResponse.json({ evidenceId, deleted: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
