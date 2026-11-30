import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { checkCompanyNames, cleanRunBatch, cleanRunPlan, clearCompanySignalQueue, foldCompanySignalQueue, readCompanyNames } from "@/lib/competitive-intelligence/signal-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** What a clean run would do per active company. Reads only; nothing changes. */
export async function GET() {
  try {
    return NextResponse.json({ companies: await cleanRunPlan() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/**
 * One step of a clean run, for one company at a time so each request stays short.
 * `fold` folds waiting rewordings into the signals they restate (no AI call). `clear` closes the candidates waiting for review without any learning; `extract` reads one batch of
 * stored evidence with the material-change check and returns `nextOffset` until the evidence is read.
 */
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    if (!companyId) throw new CiValidationError("Choose a company.", "COMPANY_REQUIRED");
    if (body.action === "clear") return NextResponse.json(await clearCompanySignalQueue(companyId));
    // names reads one batch of unread evidence for product and project names (call again while `remaining` > 0); gone queues the names no website page contains any more (no AI).
    if (body.action === "names") return NextResponse.json(await readCompanyNames(companyId));
    if (body.action === "gone") return NextResponse.json(await checkCompanyNames(companyId));
    if (body.action === "fold") return NextResponse.json(await foldCompanySignalQueue(companyId));
    if (body.action === "extract") {
      const offset = Number.isInteger(body.offset) && Number(body.offset) >= 0 ? Number(body.offset) : 0;
      return NextResponse.json(await cleanRunBatch(companyId, offset));
    }
    throw new CiValidationError("Action must be clear, extract, fold, names or gone.", "CLEAN_RUN_ACTION_INVALID");
  } catch (error) {
    return ciErrorResponse(error);
  }
}
