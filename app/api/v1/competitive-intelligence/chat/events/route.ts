import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { resolveChatSelection } from "@/lib/competitive-intelligence/chat-selection";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { MAX_QUESTION_CHARS } from "@/lib/chat-coverage";

export const dynamic = "force-dynamic";

/** One bounded confidential extraction per selected organisation; never accepts events. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (body.approved !== true) throw new CiValidationError("Approve Timeline candidate extraction first.", "EVENT_CHAT_APPROVAL_REQUIRED", 400);
    if (typeof body.question !== "string" || !body.question.trim() || body.question.length > MAX_QUESTION_CHARS) throw new CiValidationError("Enter the reading question (up to 500 characters).", "QUESTION_INVALID", 400);
    const { statements } = await resolveChatSelection(body, getCiRepository());
    const companyIds = [...new Set(statements.map((statement) => statement.companyId))];
    const sets = [];
    for (const companyId of companyIds) {
      sets.push(await getEventService().extractChatEvents(companyId, statements.filter((statement) => statement.companyId === companyId), body.question.trim()));
    }
    return NextResponse.json({ sets, included: statements.length, organisations: companyIds.length });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
