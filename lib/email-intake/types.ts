import type {
  CandidateSource,
  EmailParticipant,
} from "../../supabase/functions/_shared/forwarded-types";

export type {
  Candidate,
  CandidateSource,
  EmailParticipant,
  ParsedForwardedEmail,
  ParseWarning,
} from "../../supabase/functions/_shared/forwarded-types";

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

export type EmailIntakeCandidate = {
  id: string;
  fieldName: string;
  value: unknown;
  confidence: number;
  source: CandidateSource;
  isSelected: boolean;
};

export type EmailIntakeCorrection = {
  id: string;
  fieldName: string;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  createdAt: string;
};

export type EmailIntakeJob = {
  id: string;
  jobType: string;
  status: string;
  attempts: number;
  failureCode: string | null;
  failureMessage: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type EmailIntakeCompanyMatch = {
  companyId: string;
  companyName: string;
  confidence: number;
  status: "suggested" | "confirmed" | "dismissed";
  evidenceId: string | null;
};

export type EmailIntakeSenderPattern = {
  id: string;
  senderEmailNormalized: string;
  patternType: "not_company" | "company_override" | "instruction";
  instruction: string;
  createdAt: string;
};

export type EmailIntakeRawPreviewStatus = {
  status: "processing" | "completed" | "failed" | "not_started";
  failureMessage: string | null;
};

export type EmailIntakeDetail = EmailIntakeListItem & {
  forwardingSender: string;
  inboundRecipient: string;
  sourceType: string;
  sourceChecksum: string;
  sourceBytes: number;
  bodyText: string | null;
  participants: Array<EmailParticipant & { role: string; confidence: number; source: CandidateSource }>;
  candidates: EmailIntakeCandidate[];
  corrections: EmailIntakeCorrection[];
  jobs: EmailIntakeJob[];
  senderPatterns: EmailIntakeSenderPattern[];
  rawPreview: EmailIntakeRawPreviewStatus;
};

export type EmailIntakeNoteEntry = {
  id: string;
  noteText: string;
  source: string;
  createdAt: string;
};

export type EmailIntakeBodyComment = {
  id: string;
  quotedText: string;
  startOffset: number | null;
  endOffset: number | null;
  commentText: string;
  isHidden: boolean;
  createdAt: string;
  updatedAt: string;
};

export type EmailIntakeAnalysisKeyFact = {
  text: string;
  source: "body" | "note" | "comment";
  quote: string;
};

export type EmailIntakeAnalysisNextStep = {
  text: string;
  basis: string | null;
};

export type EmailIntakeAnalysisOutput = {
  summary: string;
  context: string;
  keyFacts: EmailIntakeAnalysisKeyFact[];
  nextSteps: EmailIntakeAnalysisNextStep[];
};

export type EmailIntakeAnalysis = {
  id: string;
  version: number;
  status: "completed" | "unresolved";
  output: EmailIntakeAnalysisOutput | null;
  confidence: number | null;
  unresolvedReason: string | null;
  supersedesId: string | null;
  generatedAt: string;
};

export type EmailIntakeChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  suggestedCommentText: string | null;
  suggestedQuotedText: string | null;
  suggestedPatternType: "not_company" | "company_override" | "instruction" | null;
  suggestedPatternInstruction: string | null;
  createdAt: string;
};

export type EmailIntakeDashboard = {
  total: number;
  processed: number;
  needsReview: number;
  duplicates: number;
  failed: number;
  withNotes: number;
  latest: EmailIntakeListItem[];
};

export type EmailIntakeIngestionIssue = {
  id: string;
  forwardingSender: string;
  inboundRecipient: string;
  receivedAt: string;
  status: "quarantined" | "failed";
  reason: string | null;
  failureCode: string | null;
};
