import { NextResponse } from "next/server";
import {
  createEmailBodyComment,
  EmailReviewError,
  getAuthenticatedEmailReviewRepository,
} from "@/lib/email-intake/review-service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  try {
    const { emailId } = await params;
    const repository = await getAuthenticatedEmailReviewRepository();
    return NextResponse.json(await createEmailBodyComment(repository, emailId, await request.json()));
  } catch (error) {
    if (error instanceof EmailReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "The comment could not be saved." }, { status: 500 });
  }
}
