import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { captureLinkedDocument, documentCaptureResult, listPageDocuments } from "@/lib/competitive-intelligence/page-documents-server";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function validRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw new CiValidationError("Use a valid capture request ID.", "DOCUMENT_REQUEST_ID_INVALID", 400);
  return value;
}

/**
 * Without parameters: the documents this page links to (stored data only, nothing is fetched).
 * With `requestId` and `url`: the saved outcome of one capture, also without fetching.
 */
export async function GET(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const query = new URL(request.url).searchParams;
    const headers = { "Cache-Control": "no-store" };
    if (query.get("requestId") !== null) {
      const url = query.get("url");
      if (!url) throw new CiValidationError("Send the document link.", "DOCUMENT_URL_REQUIRED", 400);
      return NextResponse.json(await documentCaptureResult(evidenceId, url, validRequestId(query.get("requestId"))), { headers });
    }
    return NextResponse.json(await listPageDocuments(evidenceId), { headers });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

/** Capture one detected document. Body: { url, requestId }. A replay returns the saved outcome. */
export async function POST(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  try {
    const { evidenceId } = await context.params;
    const body = await readRequestObject(request);
    if (typeof body.url !== "string" || !body.url) throw new CiValidationError("Choose the document to capture.", "DOCUMENT_URL_REQUIRED", 400);
    return NextResponse.json(await captureLinkedDocument({ parentEvidenceId: evidenceId, url: body.url, requestId: validRequestId(body.requestId) }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
