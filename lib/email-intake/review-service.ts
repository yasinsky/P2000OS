import { z } from "zod";
import { createSupabaseServerClient } from "../supabase/server";
import { SupabaseEmailIntakeRepository } from "./supabase-repository";

export type EmailReviewRepository = Pick<
  SupabaseEmailIntakeRepository,
  | "getEmail"
  | "listBodyComments"
  | "insertBodyComment"
  | "updateBodyComment"
  | "listNoteEntries"
  | "insertNoteSupplement"
  | "recordFeedbackEvent"
>;

const commentCreateSchema = z.object({
  quotedText: z.string().min(1).max(2_000),
  startOffset: z.number().int().nonnegative().nullable().default(null),
  endOffset: z.number().int().nonnegative().nullable().default(null),
  commentText: z.string().trim().min(1).max(2_000),
});

const commentUpdateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), commentText: z.string().trim().min(1).max(2_000) }),
  z.object({ action: z.literal("hide") }),
  z.object({ action: z.literal("show") }),
  z.object({ action: z.literal("delete") }),
]);

const noteSupplementSchema = z.object({
  noteText: z.string().trim().min(1).max(5_000),
});

const chatTurnSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
});

export class EmailReviewError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "EmailReviewError";
  }
}

export async function getAuthenticatedEmailReviewRepository() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new EmailReviewError("Sign in to review this email.", 401);
  return new SupabaseEmailIntakeRepository(supabase, user.id);
}

async function requireOwnedEmail(repository: EmailReviewRepository, emailId: string) {
  const email = await repository.getEmail(emailId);
  if (!email) throw new EmailReviewError("Email not found.", 404);
  return email;
}

export async function createEmailBodyComment(
  repository: EmailReviewRepository,
  emailId: string,
  value: unknown,
) {
  const parsed = commentCreateSchema.safeParse(value);
  if (!parsed.success) throw new EmailReviewError(parsed.error.issues[0]?.message ?? "Invalid comment.", 400);
  const email = await requireOwnedEmail(repository, emailId);
  const input = parsed.data;
  if (!input.quotedText.trim()) throw new EmailReviewError("Select non-whitespace email text.", 400);
  const body = email.bodyText ?? "";
  const bothOffsets = input.startOffset != null && input.endOffset != null;
  if ((input.startOffset == null) !== (input.endOffset == null)) {
    throw new EmailReviewError("Both selection offsets are required.", 400);
  }
  if (
    bothOffsets
    && (input.endOffset! <= input.startOffset! || body.slice(input.startOffset!, input.endOffset!) !== input.quotedText)
  ) {
    throw new EmailReviewError("The selected quote no longer matches the original email.", 409);
  }
  if (!bothOffsets && !body.includes(input.quotedText)) {
    throw new EmailReviewError("The selected quote was not found in the original email.", 409);
  }

  const existing = (await repository.listBodyComments(emailId)).find((comment) =>
    comment.quotedText === input.quotedText
    && comment.startOffset === input.startOffset
    && comment.endOffset === input.endOffset
    && comment.commentText === input.commentText
  );
  if (existing) return { comment: existing, duplicate: true };
  const comment = await repository.insertBodyComment({ emailId, ...input });
  if (!comment) throw new EmailReviewError("The comment could not be saved.", 500);
  await repository.recordFeedbackEvent({
    eventType: "analysis_comment",
    emailId,
    senderEmailNormalized: email.originalSenderEmail,
    targetRef: "body_comment",
    beforeValue: input.quotedText,
    afterValue: input.commentText,
  });
  return { comment, duplicate: false };
}

export async function updateEmailBodyComment(
  repository: EmailReviewRepository,
  emailId: string,
  commentId: string,
  value: unknown,
) {
  const parsed = commentUpdateSchema.safeParse(value);
  if (!parsed.success) throw new EmailReviewError(parsed.error.issues[0]?.message ?? "Invalid comment update.", 400);
  await requireOwnedEmail(repository, emailId);
  const changes = parsed.data.action === "edit"
    ? { commentText: parsed.data.commentText }
    : parsed.data.action === "hide"
      ? { isHidden: true }
      : parsed.data.action === "show"
        ? { isHidden: false }
        : { deleted: true };
  const updated = await repository.updateBodyComment(emailId, commentId, changes);
  if (!updated) throw new EmailReviewError("Comment not found.", 404);
  return { updated: true };
}

export async function createEmailNoteSupplement(
  repository: EmailReviewRepository,
  emailId: string,
  value: unknown,
) {
  const parsed = noteSupplementSchema.safeParse(value);
  if (!parsed.success) throw new EmailReviewError(parsed.error.issues[0]?.message ?? "Invalid note.", 400);
  await requireOwnedEmail(repository, emailId);
  const existing = (await repository.listNoteEntries(emailId)).find((note) =>
    note.source === "user_supplement" && note.noteText === parsed.data.noteText
  );
  if (existing) return { note: existing, duplicate: true };
  const note = await repository.insertNoteSupplement(emailId, parsed.data.noteText);
  if (!note) throw new EmailReviewError("The note could not be saved.", 500);
  return { note, duplicate: false };
}

export function parseChatTurn(value: unknown) {
  const parsed = chatTurnSchema.safeParse(value);
  if (!parsed.success) throw new EmailReviewError(parsed.error.issues[0]?.message ?? "Invalid chat message.", 400);
  return parsed.data;
}
