export type CandidateSource =
  | "mime_header"
  | "forwarded_header"
  | "postmark_envelope"
  | "body_pattern"
  | "manual";

export type Candidate<T> = {
  value: T | null;
  confidence: number;
  source: CandidateSource;
  rawValue?: string;
};

export type EmailParticipant = {
  displayName: string | null;
  emailRaw: string;
  emailNormalized: string;
};

export type ParseWarning = {
  code:
    | "FORWARD_BOUNDARY_NOT_FOUND"
    | "ORIGINAL_HEADERS_UNCERTAIN"
    | "ORIGINAL_SENDER_MISSING"
    | "ORIGINAL_BODY_MISSING";
  message: string;
};

export type ParsedForwardedEmail = {
  note: {
    text: string | null;
    confidence: number;
    sourceRange?: { start: number; end: number };
  };
  original: {
    messageId: Candidate<string>;
    sender: Candidate<EmailParticipant>;
    recipients: Candidate<EmailParticipant[]>;
    cc: Candidate<EmailParticipant[]>;
    subject: Candidate<string>;
    sentAt: Candidate<string>;
    bodyText: Candidate<string>;
  };
  boundary: {
    type: string | null;
    confidence: number;
  };
  warnings: ParseWarning[];
  overallConfidence: number;
};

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
