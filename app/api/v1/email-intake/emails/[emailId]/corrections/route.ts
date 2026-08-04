import { NextResponse } from "next/server";
import { correctEmailField, EmailIntakeValidationError } from "@/lib/email-intake/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  try {
    const { emailId } = await params;
    return NextResponse.json(await correctEmailField(emailId, await request.json()));
  } catch (error) {
    if (error instanceof EmailIntakeValidationError) {
      const status = error.message === "Email not found."
        ? 404
        : error.message === "Sign in before correcting an email." ? 401 : 400;
      return NextResponse.json({ error: error.message }, { status });
    }
    return NextResponse.json({ error: "The correction could not be saved." }, { status: 500 });
  }
}
