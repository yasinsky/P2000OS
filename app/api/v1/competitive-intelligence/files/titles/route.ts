import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { MAX_TITLE_ITEMS, titleFiles, type TitleItem } from "@/lib/dataset-file-titles";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// Explicit opt-in AI suggestions. The caller reviews every proposed title before applying it.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_TITLE_ITEMS) {
      throw new CiValidationError(`Choose 1-${MAX_TITLE_ITEMS} files.`, "INVALID_TITLE_ITEMS", 400);
    }
    const items: TitleItem[] = body.items.map((item: unknown) => {
      if (!item || typeof item !== "object" || !("key" in item) || !("markdown" in item)
        || typeof item.key !== "string" || !item.key || item.key.length > 120
        || typeof item.markdown !== "string" || !item.markdown.trim() || item.markdown.length > 1_000_000) {
        throw new CiValidationError("Each suggestion needs a valid key and readable text.", "INVALID_TITLE_ITEMS", 400);
      }
      return { key: item.key, markdown: item.markdown };
    });
    return NextResponse.json(await titleFiles(items));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
