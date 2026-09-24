import { z } from "zod";
import {
  createDeduplicationFingerprint,
  normalizeEmailAddress,
  parseForwardedEmail,
  sha256,
} from "./parser";
import { getEmailIntakeRepository } from "./repository";
import { getSupabaseEmailIntakeRepository } from "./supabase-repository";

const manualCaptureSchema = z.object({
  forwardingSender: z.string().trim().email().max(320),
  inboundRecipient: z.string().trim().email().max(320).default("capture+manual@inbound.example.com"),
  rawSource: z.string().min(1).max(250_000),
  receivedAt: z.string().datetime().optional(),
});

const correctionSchema = z.object({
  fieldName: z.enum(["subject", "original_sender_email", "sent_at"]),
  value: z.string().trim().min(1).max(500),
  reason: z.string().trim().max(1000).optional(),
});

export class EmailIntakeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailIntakeValidationError";
  }
}

export async function captureManualForward(value: unknown) {
  const parsedInput = manualCaptureSchema.safeParse(value);
  if (!parsedInput.success) {
    throw new EmailIntakeValidationError(parsedInput.error.issues[0]?.message ?? "Invalid capture payload.");
  }
  const input = parsedInput.data;
  const repository = getEmailIntakeRepository();
  const checksum = await sha256(input.rawSource);
  const existing = await repository.findPreservedByChecksum(checksum);
  if (existing?.emailId) return { emailId: existing.emailId, duplicateRequest: true };

  let ingestionId = existing?.ingestionId ?? crypto.randomUUID();
  const receivedAt = input.receivedAt ?? new Date().toISOString();
  if (!existing) {
    try {
      await repository.preserveIngestion({
        id: ingestionId,
        checksum,
        sourceBytes: new TextEncoder().encode(input.rawSource).byteLength,
        rawSource: input.rawSource,
        forwardingSenderRaw: input.forwardingSender,
        forwardingSenderNormalized: normalizeEmailAddress(input.forwardingSender),
        inboundRecipient: input.inboundRecipient,
        receivedAt,
      });
    } catch (error) {
      const raced = await repository.findPreservedByChecksum(checksum);
      if (raced?.emailId) return { emailId: raced.emailId, duplicateRequest: true };
      if (raced) ingestionId = raced.ingestionId;
      if (!raced) throw error;
    }
  }

  try {
    const parsed = parseForwardedEmail(input.rawSource);
    const bodyHash = await sha256(parsed.original.bodyText.value ?? "");
    const noteHash = parsed.note.text ? await sha256(parsed.note.text) : null;
    const fingerprint = await createDeduplicationFingerprint({
      userId: "pmm-os-private-workspace",
      messageId: parsed.original.messageId.value,
      subject: parsed.original.subject.value,
      sender: parsed.original.sender.value?.emailNormalized,
      sentAt: parsed.original.sentAt.value,
      bodyText: parsed.original.bodyText.value,
    });
    const duplicate = await repository.findEmailByFingerprint(fingerprint);
    const emailId = crypto.randomUUID();
    const result = await repository.persistParsed({
      emailId,
      ingestionId,
      receivedAt,
      parsed,
      bodyHash,
      noteHash,
      fingerprint,
      duplicateOfEmailId: duplicate?.id ?? null,
    });
    return { ...result, duplicateRequest: false, warnings: parsed.warnings };
  } catch (error) {
    await repository.markIngestionFailed(
      ingestionId,
      "FORWARDED_EMAIL_PARSE_FAILED",
      "The source was preserved, but deterministic parsing did not complete.",
    );
    throw error;
  }
}

export async function correctEmailField(emailId: string, value: unknown) {
  const parsed = correctionSchema.safeParse(value);
  if (!parsed.success) {
    throw new EmailIntakeValidationError(parsed.error.issues[0]?.message ?? "Invalid correction.");
  }
  if (parsed.data.fieldName === "original_sender_email" && !z.string().email().safeParse(parsed.data.value).success) {
    throw new EmailIntakeValidationError("Enter a valid sender email address.");
  }
  if (parsed.data.fieldName === "sent_at" && !Number.isFinite(Date.parse(parsed.data.value))) {
    throw new EmailIntakeValidationError("Enter a valid sent date.");
  }
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) throw new EmailIntakeValidationError("Sign in before correcting an email.");
  const before = await repository.getEmail(emailId);
  const result = await repository.applyCorrection({ emailId, ...parsed.data });
  if (!result) throw new EmailIntakeValidationError("Email not found.");
  await repository.recordFeedbackEvent({
    eventType: "field_corrected",
    emailId,
    senderEmailNormalized: before?.originalSenderEmail ?? null,
    targetRef: parsed.data.fieldName,
    beforeValue: before ? previousFieldValue(before, parsed.data.fieldName) : null,
    afterValue: parsed.data.value,
  });
  return result;
}

function previousFieldValue(
  email: { subject: string | null; originalSenderEmail: string | null; sentAt: string | null },
  fieldName: "subject" | "original_sender_email" | "sent_at",
) {
  if (fieldName === "subject") return email.subject;
  if (fieldName === "original_sender_email") return email.originalSenderEmail;
  return email.sentAt;
}
