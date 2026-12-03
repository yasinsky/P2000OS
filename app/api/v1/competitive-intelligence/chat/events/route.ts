import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { resolveChatSelection } from "@/lib/competitive-intelligence/chat-selection";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { getEventService } from "@/lib/competitive-intelligence/event-service-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { MAX_QUESTION_CHARS, MAX_CHAT_STATEMENTS } from "@/lib/chat-coverage";

const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function requestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw new CiValidationError("Use a valid candidate request ID.", "EVENT_REQUEST_ID_INVALID", 400);
  return value;
}

/** Retrieve only; a refresh never starts another AI extraction. */
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const id = requestId(query.get("requestId"));
    const companyIds = [...new Set(query.getAll("companyId"))];
    if (!companyIds.length || companyIds.length > MAX_CHAT_STATEMENTS || companyIds.some((id) => !id || id.length > 100)) throw new CiValidationError("Choose the organisations to check.", "EVENT_COMPANIES_INVALID", 400);
    const sets = await Promise.all(companyIds.map((companyId) => getEventService().chatEventResult(companyId, id)));
    return NextResponse.json({ sets }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return ciErrorResponse(error); }
}

export const dynamic = "force-dynamic";

/** One bounded confidential extraction per selected organisation; never accepts events. */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    if (body.approved !== true) throw new CiValidationError("Approve Timeline candidate extraction first.", "EVENT_CHAT_APPROVAL_REQUIRED", 400);
    if (typeof body.question !== "string" || !body.question.trim() || body.question.length > MAX_QUESTION_CHARS) throw new CiValidationError("Enter the reading question (up to 500 characters).", "QUESTION_INVALID", 400);
    const id = body.requestId === undefined ? undefined : requestId(body.requestId);
    const { statements } = await resolveChatSelection(body, getCiRepository());
    const companyIds = [...new Set(statements.map((statement) => statement.companyId))];
    const sets = [];
    for (const companyId of companyIds) {
      sets.push(await getEventService().extractChatEvents(companyId, statements.filter((statement) => statement.companyId === companyId), body.question.trim(), id));
    }
    return NextResponse.json({ sets, included: statements.length, organisations: companyIds.length });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
