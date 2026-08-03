import { NextResponse } from "next/server";
import { captureManualForward, EmailIntakeValidationError } from "@/lib/email-intake/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const result = await captureManualForward(await request.json());
    return NextResponse.json(result, { status: result.duplicateRequest ? 200 : 201 });
  } catch (error) {
    if (error instanceof EmailIntakeValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error(JSON.stringify({ event: "email_intake.capture_failed", error: error instanceof Error ? error.message : "unknown" }));
    return NextResponse.json({ error: "The source could not be captured. No email content was logged." }, { status: 500 });
  }
}
