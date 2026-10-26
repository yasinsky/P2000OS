import { NextResponse } from "next/server";
import { MAX_QUESTION_CHARS, READING_TASKS, answerEvidenceQuestion } from "@/lib/competitive-intelligence/evidence-chat";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { resolveChatSelection } from "@/lib/competitive-intelligence/chat-selection";

export const dynamic = "force-dynamic";

// POST { question, statementIds }: answers from exactly those statements. The
// server re-derives them from stored evidence; client-sent text is never trusted.
export async function POST(request: Request) {
  try {
    const body = await readRequestObject(request);
    const task = READING_TASKS.find((item) => item === (body.task ?? "question"));
    if (!task) throw new CiValidationError("Choose a supported reading task.", "CHAT_TASK_INVALID", 400);
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > MAX_QUESTION_CHARS) {
      throw new CiValidationError(`Ask a question of up to ${MAX_QUESTION_CHARS} characters.`, "QUESTION_INVALID", 400);
    }
    const { statements } = await resolveChatSelection(body, getCiRepository());
    return NextResponse.json(await answerEvidenceQuestion(question, statements, { task }));
  } catch (error) {
    return ciErrorResponse(error);
  }
}
