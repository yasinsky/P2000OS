export type EmailIntakeStatus =
  | "processed"
  | "needs_review"
  | "quarantined"
  | "duplicate"
  | "failed";

export type EmailIntakeListItem = {
  id: string;
  ingestionId: string;
  subject: string | null;
  bodySnippet: string | null;
  originalSenderName: string | null;
  originalSenderEmail: string | null;
  sentAt: string | null;
  receivedAt: string;
  noteText: string | null;
  parsingStatus: EmailIntakeStatus;
  overallConfidence: number;
  duplicateOfEmailId: string | null;
  hasAttachments: boolean;
  createdAt: string;
  matchedDocumentType?: "subject" | "original_email" | "user_note" | null;
  archivedAt: string | null;
  deletedAt: string | null;
  matchedCompany: EmailIntakeCompanyMatch | null;
};

export type EmailIntakeCompanyMatch = {
  companyId: string;
  companyName: string;
  confidence: number;
  status: "suggested" | "confirmed" | "dismissed";
  evidenceId: string | null;
};
