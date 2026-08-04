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
