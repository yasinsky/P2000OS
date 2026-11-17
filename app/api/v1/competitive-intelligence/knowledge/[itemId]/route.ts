import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// DELETE: remove an accepted knowledge item from the company's knowledge. The row is kept for audit.
export async function DELETE(_request: Request, context: { params: Promise<{ itemId: string }> }) {
  try {
    const { itemId } = await context.params;
    const removed = await getCiRepository().removeKnowledgeItem(itemId, null);
    if (!removed) throw new CiValidationError("That knowledge item was not found or is already removed.", "KNOWLEDGE_ITEM_NOT_FOUND", 404);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
