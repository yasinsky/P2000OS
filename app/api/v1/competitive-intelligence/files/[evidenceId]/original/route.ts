import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { downloadName, parseAsset } from "@/lib/file-asset-keys";
import { readOriginal } from "@/lib/file-assets";

export const dynamic = "force-dynamic";

// GET: the stored original of an uploaded file. Inline by default (opens in a tab), attachment with ?download=1.
// Served through the app, behind the same Access guard as the rest of the API; the bucket has no public URL.
export async function GET(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const evidence = await getCiRepository().getEvidence(evidenceId);
    const asset = parseAsset(((evidence?.metadata ?? {}) as { file?: { asset?: unknown } }).file?.asset);
    if (!evidence || !asset) throw new CiValidationError("The original file was not kept for this item.", "ORIGINAL_NOT_STORED", 404);
    const object = await readOriginal(asset.key);
    if (!object) throw new CiValidationError("The original file could not be found.", "ORIGINAL_MISSING", 404);
    const attachment = new URL(request.url).searchParams.get("download") === "1";
    const name = downloadName(asset.name, asset.key.slice(asset.key.lastIndexOf(".") + 1));
    return new Response(object.body, {
      headers: {
        "content-type": asset.contentType,
        "content-length": String(object.size),
        "content-disposition": `${attachment ? "attachment" : "inline"}; filename="${name.ascii}"; filename*=UTF-8''${name.encoded}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
