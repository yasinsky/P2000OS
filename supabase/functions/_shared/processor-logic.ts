import type { ParsedForwardedEmail } from "./forwarded-types.ts";

export const CORRECTION_FIELD_TO_PARSER_FIELD = {
  subject: "original_subject",
  original_sender_email: "original_sender",
  sent_at: "original_sent_at",
} as const;

export type ParserFieldName =
  | "original_sender"
  | "original_recipients"
  | "original_cc"
  | "original_subject"
  | "original_sent_at"
  | "original_body";

type ExistingCandidateSelection = {
  field_name: string;
  source: string;
  is_selected: boolean;
};

export function protectedParserFields(
  correctionFieldNames: string[],
  selectedCandidates: ExistingCandidateSelection[],
) {
  const protectedFields = new Set<ParserFieldName>();
  for (const fieldName of correctionFieldNames) {
    const parserField = CORRECTION_FIELD_TO_PARSER_FIELD[fieldName as keyof typeof CORRECTION_FIELD_TO_PARSER_FIELD];
    if (parserField) protectedFields.add(parserField);
  }
  for (const candidate of selectedCandidates) {
    if (!candidate.is_selected || candidate.source !== "manual") continue;
    const parserField = CORRECTION_FIELD_TO_PARSER_FIELD[candidate.field_name as keyof typeof CORRECTION_FIELD_TO_PARSER_FIELD]
      ?? candidate.field_name;
    if (["original_subject", "original_sender", "original_sent_at"].includes(parserField)) {
      protectedFields.add(parserField as ParserFieldName);
    }
  }
  return protectedFields;
}

export function parserCandidateRows(
  parsed: ParsedForwardedEmail,
  protectedFields: ReadonlySet<ParserFieldName>,
) {
  const candidates = [
    ["original_sender", parsed.original.sender],
    ["original_recipients", parsed.original.recipients],
    ["original_cc", parsed.original.cc],
    ["original_subject", parsed.original.subject],
    ["original_sent_at", parsed.original.sentAt],
    ["original_body", parsed.original.bodyText],
  ] as const;
  return candidates.map(([fieldName, candidate]) => ({
    fieldName,
    value: candidate.value,
    confidence: candidate.confidence,
    source: candidate.source,
    isSelected: candidate.value != null && !protectedFields.has(fieldName),
  }));
}

export function preserveCorrectedColumns(input: {
  parsed: ParsedForwardedEmail;
  protectedFields: ReadonlySet<ParserFieldName>;
  existing: {
    subject_raw: string | null;
    sent_at: string | null;
    original_sender_name: string | null;
    original_sender_email_raw: string | null;
    original_sender_email_normalized: string | null;
  } | null;
}) {
  const parsedSender = input.parsed.original.sender.value;
  const preserveSubject = input.existing && input.protectedFields.has("original_subject");
  const preserveSentAt = input.existing && input.protectedFields.has("original_sent_at");
  const preserveSender = input.existing && input.protectedFields.has("original_sender");
  return {
    subjectRaw: preserveSubject ? input.existing!.subject_raw : input.parsed.original.subject.value,
    sentAt: preserveSentAt ? input.existing!.sent_at : input.parsed.original.sentAt.value,
    senderName: preserveSender ? input.existing!.original_sender_name : parsedSender?.displayName ?? null,
    senderEmailRaw: preserveSender ? input.existing!.original_sender_email_raw : parsedSender?.emailRaw ?? null,
    senderEmailNormalized: preserveSender
      ? input.existing!.original_sender_email_normalized
      : parsedSender?.emailNormalized ?? null,
  };
}
