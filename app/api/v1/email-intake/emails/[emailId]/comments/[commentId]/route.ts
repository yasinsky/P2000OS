import { NextResponse } from "next/server";
import {
  EmailReviewError,
  getAuthenticatedEmailReviewRepository,
  updateEmailBodyComment,
} from "@/lib/email-intake/review-service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ emailId: string; commentId: string }> },
) {
  try {
    const { emailId, commentId } = await params;
    const repository = await getAuthenticatedEmailReviewRepository();
    return NextResponse.json(await updateEmailBodyComment(
      repository,
      emailId,
      commentId,
      await request.json(),
    ));
  } catch (error) {
    if (error instanceof EmailReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "The comment could not be updated." }, { status: 500 });
  }
}
