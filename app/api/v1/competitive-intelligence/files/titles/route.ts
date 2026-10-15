import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { MAX_TITLE_ITEMS, titleFiles, type TitleItem } from "@/lib/dataset-file-titles";

export const dynamic = "force-dynamic";

// POST { items: [{ key, markdown, fallback }] }: four-word titles for files queued for manual review,
// from their Markdown. Uses the cheapest routed model and falls back to the subject when AI is unavailable.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const items: TitleItem[] = (Array.isArray(body.items) ? body.items : [])
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({ key: String(item.key ?? "").slice(0, 120), markdown: String(item.markdown ?? ""), fallback: String(item.fallback ?? "") }))
      .filter((item) => item.key && item.markdown)
      .slice(0, MAX_TITLE_ITEMS);
    return NextResponse.json(await titleFiles(items));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
