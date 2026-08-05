import { NextResponse } from "next/server";
import { submitEmailChatTurn } from "@/lib/email-intake/chat";
import {
  EmailReviewError,
  getAuthenticatedEmailReviewRepository,
  parseChatTurn,
} from "@/lib/email-intake/review-service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  try {
    const { emailId } = await params;
    const input = parseChatTurn(await request.json());
    const repository = await getAuthenticatedEmailReviewRepository();
    return NextResponse.json(await submitEmailChatTurn(emailId, input.message, { repository }));
  } catch (error) {
    if (error instanceof EmailReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Error && error.message === "Email not found.") {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return NextResponse.json({ error: "The chat turn could not be completed." }, { status: 500 });
  }
}
