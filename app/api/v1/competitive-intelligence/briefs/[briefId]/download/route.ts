import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ briefId: string }> },
) {
  try {
    const { briefId } = await context.params;
    const brief = await getCiRepository().getBrief(briefId);
    if (!brief) {
      throw new CiValidationError("Brief not found.", "BRIEF_NOT_FOUND", 404);
    }
    const filename = `${brief.companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-competitive-brief-v${brief.version}.md`;
    return new Response(brief.contentMarkdown, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

