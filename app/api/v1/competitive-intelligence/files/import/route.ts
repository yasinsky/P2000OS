import { NextResponse } from "next/server";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { importCapturedEmail, listImportableEmails } from "@/lib/dataset-files-import";

export const dynamic = "force-dynamic";

// GET: the captured emails that can be imported as Files.
export async function GET() {
  try {
    return NextResponse.json({ emails: await listImportableEmails() });
  } catch (error) {
    return ciErrorResponse(error);
  }
}

// POST { emailId }: import one captured email through the deterministic converter.
// The client loops over GET's list so each request stays short; re-running is safe.
export async function POST(request: Request) {
  try {
    const { emailId } = await readRequestObject(request);
    if (typeof emailId !== "string" || !emailId) throw new CiValidationError("Choose an email to import.", "EMAIL_REQUIRED", 400);
    return NextResponse.json(await importCapturedEmail(emailId));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
