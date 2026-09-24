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

export type EmailIntakeFeedbackEventType =
  | "match_confirmed"
  | "match_rejected"
  | "not_company"
  | "field_corrected"
  | "link_dismissed"
  | "link_restored"
  | "link_category_changed"
  | "analysis_comment";

export type EmailIntakeFeedbackEvent = {
  id: string;
  eventType: EmailIntakeFeedbackEventType;
  emailId: string | null;
  senderEmailNormalized: string | null;
  senderDomain: string | null;
  targetRef: string | null;
  beforeValue: unknown;
  afterValue: unknown;
  createdAt: string;
};

export type EmailIntakeSenderLinkRule = {
  id: string;
  senderEmailNormalized: string;
  linkSignature: string;
  action: "dismiss" | "classify";
  category: EmailIntakeLinkEvidence["category"] | null;
  description: string;
  observationCount: number;
  appliedCount: number;
  lastAppliedAt: string | null;
  createdAt: string;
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

export type EmailIntakeConfidenceInference = {
  value: string | null;
  confidence: number;
  uncertainty: string | null;
};

export type EmailIntakeRawLink = {
  label: string | null;
  url: string;
  trackedParameters: string[];
};

export type EmailIntakeLinkEvidence = {
  id: string;
  rawUrl: string;
  resolvedUrl: string | null;
  category: "tracking" | "unsubscribe" | "unclassified" | "content" | "social" | "utility";
  label: string | null;
  position: number;
  contentType: string | null;
  storedContentPath: string | null;
  normalizedText: string | null;
  fetchedAt: string | null;
  isBrowserPreview: boolean;
  dismissedAt: string | null;
};

export type EmailIntakeRawExtraction = {
  sender: string | null;
  company: string | null;
  campaignName: string | null;
  subject: string | null;
  publicationDate: string | null;
  ctas: Array<{ label: string; url: string | null }>;
  links: EmailIntakeRawLink[];
  images: Array<{ src: string; alt: string | null }>;
  presenters: string[];
  products: string[];
  brands: string[];
  partnerCompanies: string[];
  eventType: string | null;
  contentFormat: string | null;
  attachments: Array<{ filename: string; contentType: string; byteSize: number }>;
};

export type EmailIntakePersonaInference = {
  name: string;
  priority: "primary" | "secondary";
  buyingRole: string | null;
  confidence: number;
  uncertainty: string | null;
};

export type EmailIntakeCampaignInterpretation = {
  campaignType: EmailIntakeConfidenceInference;
  primaryObjective: EmailIntakeConfidenceInference;
  secondaryObjective: EmailIntakeConfidenceInference;
  targetAudience: EmailIntakeConfidenceInference;
  expectedConversion: EmailIntakeConfidenceInference;
  callToAction: EmailIntakeConfidenceInference;
  businessStage: EmailIntakeConfidenceInference;
  marketingMotion: EmailIntakeConfidenceInference;
  expectedFollowUpSequence: EmailIntakeConfidenceInference;
};

export type EmailIntakeBusinessInterpretation = {
  campaign: EmailIntakeCampaignInterpretation;
  funnelStage: EmailIntakeConfidenceInference;
  targetPersonas: EmailIntakePersonaInference[];
  targetIndustries: Array<EmailIntakeConfidenceInference>;
  buyingCommittee: Array<EmailIntakeConfidenceInference>;
  customerMaturity: EmailIntakeConfidenceInference;
  businessGoals: Array<EmailIntakeConfidenceInference>;
  messagingStrategy: EmailIntakeConfidenceInference;
  positioningStrategy: EmailIntakeConfidenceInference;
  competitiveNarrative: EmailIntakeConfidenceInference;
  likelyInternalKpi: EmailIntakeConfidenceInference;
};

export type EmailIntakeEvidenceType =
  | "positioning_statement"
  | "market_belief"
  | "pain_point"
  | "customer_problem"
  | "differentiator"
  | "competitive_claim"
  | "product_signal"
  | "feature_signal"
  | "roadmap_hint"
  | "strategic_theme"
  | "partnership"
  | "technology_mention"
  | "compliance_mention"
  | "ai_messaging"
  | "pricing_signal"
  | "geographic_expansion"
  | "industry_focus"
  | "hiring_signal"
  | "organizational_change"
  | "customer_reference";

export type EmailIntakeEvidenceObject = {
  evidenceType: EmailIntakeEvidenceType;
  normalizedTitle: string;
  description: string;
  supportingQuote: string;
  confidence: number;
  semanticTags: string[];
  sourceParagraph: string;
  extractedEntities: string[];
  claimNature: "explicit" | "inferred";
};

export type EmailIntakeNarrativeAnalysis = {
  changeType: "first_observation" | "continuation" | "new_theme" | "reinforcement" | "messaging_shift" | "product_evolution" | "strategic_pivot" | "uncertain";
  whatChanged: string;
  genuinelyNew: string[];
  reinforcedThemes: string[];
  priorEmailIds: string[];
  timeline: Array<{
    emailId: string;
    date: string | null;
    theme: string;
    description: string;
  }>;
  confidence: number;
  uncertainty: string | null;
};

export type EmailIntakeKnowledgeGraphNode = {
  id: string;
  type: "company" | "campaign" | "product" | "partner" | "theme" | "persona" | "industry" | "pain_point" | "feature" | "market_belief";
  label: string;
  confidence: number;
};

export type EmailIntakeKnowledgeGraphEdge = {
  sourceId: string;
  targetId: string;
  relationship: string;
  confidence: number;
  evidenceQuote: string | null;
};

export type EmailIntakeAnalysisOutput = {
  executiveBrief: {
    whatHappened: string;
    whyItMatters: string;
    genuinelyNew: string;
    whatToTrack: string[];
    strategySignal: string;
    confidence: number;
    uncertainty: string | null;
  };
  rawExtraction: EmailIntakeRawExtraction;
  businessInterpretation: EmailIntakeBusinessInterpretation;
  evidenceObjects: EmailIntakeEvidenceObject[];
  narrative: EmailIntakeNarrativeAnalysis;
  knowledgeGraph: {
    nodes: EmailIntakeKnowledgeGraphNode[];
    edges: EmailIntakeKnowledgeGraphEdge[];
  };
};

export type EmailIntakeSemanticSegment = {
  section: "entire_email" | "executive_summary" | "positioning" | "pain_points" | "themes" | "campaign" | "products" | "partnerships" | "market_beliefs" | "feature_signals";
  content: string;
  contentHash: string;
  embedding: number[] | null;
  embeddingStatus: "completed" | "unresolved";
  embeddingModel: string | null;
  unresolvedReason: string | null;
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
