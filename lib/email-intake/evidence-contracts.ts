import { z } from "zod";

export const EMAIL_EVIDENCE_CONTRACT_VERSION = "email-evidence-contracts-v1";

export const EMAIL_PRELIMINARY_CATEGORIES = [
  "competitor_communication",
  "product_communication_reference",
  "governance_source",
  "industry_signal",
  "commercial_offer",
  "unknown",
] as const;

export const emailPreliminaryCategorySchema = z.enum(
  EMAIL_PRELIMINARY_CATEGORIES,
);
export type EmailPreliminaryCategory = z.infer<
  typeof emailPreliminaryCategorySchema
>;

export const EMAIL_SECONDARY_FRAMEWORK_IDS = [
  "competitor-communication",
  "product-communication-reference",
  "governance-source",
  "industry-signal",
  "commercial-offer",
] as const;

export const emailSecondaryFrameworkIdSchema = z.enum(
  EMAIL_SECONDARY_FRAMEWORK_IDS,
);
export type EmailSecondaryFrameworkId = z.infer<
  typeof emailSecondaryFrameworkIdSchema
>;

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/i, "Expected a SHA-256 checksum");
const confidenceSchema = z.number().min(0).max(1);
const boundedTextSchema = z.string().trim().min(1).max(4_000);
const shortTextSchema = z.string().trim().min(1).max(500);
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoDateTimeSchema = z.string().datetime({ offset: true });

export const evidenceRegionSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();
export type EvidenceRegion = z.infer<typeof evidenceRegionSchema>;

const sourceReferenceBaseShape = {
  referenceId: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(240),
} as const;

export const emailTextSourceReferenceSchema = z.object({
  ...sourceReferenceBaseShape,
  sourceType: z.literal("email_text"),
  emailId: z.string().uuid(),
  sourceChecksum: checksumSchema,
  field: z.enum(["forwarding_note", "subject", "original_body", "header"]),
  quote: boundedTextSchema,
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().positive(),
}).strict().superRefine((reference, context) => {
  if (reference.endOffset <= reference.startOffset) {
    context.addIssue({
      code: "custom",
      path: ["endOffset"],
      message: "endOffset must be greater than startOffset",
    });
  }
  if (reference.endOffset - reference.startOffset !== reference.quote.length) {
    context.addIssue({
      code: "custom",
      path: ["quote"],
      message: "Quote length must match the declared source span",
    });
  }
});

export const attachmentSourceReferenceSchema = z.object({
  ...sourceReferenceBaseShape,
  sourceType: z.literal("attachment"),
  emailId: z.string().uuid(),
  attachmentId: z.string().uuid(),
  checksum: checksumSchema,
  filename: z.string().trim().min(1).max(300),
  page: z.number().int().positive(),
  region: evidenceRegionSchema,
  excerpt: boundedTextSchema.optional(),
}).strict();

export const visualSourceReferenceSchema = z.object({
  ...sourceReferenceBaseShape,
  sourceType: z.literal("visual"),
  emailId: z.string().uuid(),
  artifactId: z.string().uuid(),
  artifactChecksum: checksumSchema,
  viewport: z.enum(["desktop", "mobile"]),
  pageIndex: z.number().int().nonnegative(),
  region: evidenceRegionSchema,
  observedFeature: shortTextSchema,
}).strict();

export const connectedEvidenceSourceReferenceSchema = z.object({
  ...sourceReferenceBaseShape,
  sourceType: z.literal("connected_evidence"),
  sourceSystem: z.enum(["email_intake", "compete"]),
  sourceId: z.string().trim().min(1).max(200),
  sourceVersion: z.string().trim().min(1).max(120),
  claim: boundedTextSchema,
  claimHash: checksumSchema,
}).strict();

export const externalSourceReferenceSchema = z.object({
  ...sourceReferenceBaseShape,
  sourceType: z.literal("external"),
  url: z.string().url().max(2_000),
  title: z.string().trim().min(1).max(500),
  publisher: z.string().trim().min(1).max(300),
  publishedAt: isoDateTimeSchema.nullable(),
  retrievedAt: isoDateTimeSchema,
  excerpt: boundedTextSchema,
  excerptHash: checksumSchema,
  sourceClass: z.enum(["official_primary", "primary", "secondary"]),
}).strict();

export const pmmEvidenceSourceReferenceSchema = z.discriminatedUnion(
  "sourceType",
  [
    emailTextSourceReferenceSchema,
    attachmentSourceReferenceSchema,
    visualSourceReferenceSchema,
    connectedEvidenceSourceReferenceSchema,
    externalSourceReferenceSchema,
  ],
);
export type PmmEvidenceSourceReference = z.infer<
  typeof pmmEvidenceSourceReferenceSchema
>;

export function validateEmailTextSourceReference(
  reference: z.infer<typeof emailTextSourceReferenceSchema>,
  sourceText: string,
): boolean {
  return sourceText.slice(reference.startOffset, reference.endOffset) === reference.quote;
}

const preliminarySourceSignalSchema = z.object({
  signalId: z.string().trim().min(1).max(160),
  kind: z.enum([
    "sender",
    "header",
    "link_domain",
    "attachment",
    "date_or_deadline",
    "duplicate_or_sequence",
    "visual",
    "local_evidence",
    "text_span",
  ]),
  value: shortTextSchema,
  confidence: confidenceSchema,
  sourceReferenceId: z.string().trim().min(1).max(160).nullable(),
}).strict();

const categoryScoreSchema = z.object({
  category: emailPreliminaryCategorySchema,
  probability: confidenceSchema,
}).strict();

const entityCandidateSchema = z.object({
  entityType: z.enum([
    "organisation",
    "product",
    "person",
    "market",
    "topic",
    "regulation",
    "campaign",
  ]),
  name: z.string().trim().min(1).max(240),
  normalizedName: z.string().trim().min(1).max(240),
  confidence: confidenceSchema,
  sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
}).strict();

const dateCandidateSchema = z.object({
  kind: z.enum(["sent", "published", "deadline", "event", "valid_until"]),
  date: isoDateSchema,
  label: z.string().trim().min(1).max(240),
  confidence: confidenceSchema,
  sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
}).strict();

export const emailPreliminaryOutputSchema = z.object({
  contractVersion: z.literal(EMAIL_EVIDENCE_CONTRACT_VERSION),
  primaryCategory: emailPreliminaryCategorySchema,
  secondaryCategories: z.array(emailPreliminaryCategorySchema).max(5),
  categoryScores: z.array(categoryScoreSchema).length(
    EMAIL_PRELIMINARY_CATEGORIES.length,
  ),
  classificationConfidence: confidenceSchema,
  signal: z.string().trim().min(1).max(700),
  rationale: z.array(shortTextSchema).min(1).max(8),
  evidencePriority: z.enum(["low", "normal", "high", "urgent"]),
  sourceRole: z.enum([
    "competitor",
    "customer_or_user",
    "supplier",
    "authority",
    "publisher_or_analyst",
    "partner",
    "internal",
    "unknown",
  ]),
  sourceReferences: z.array(pmmEvidenceSourceReferenceSchema).max(30),
  sourceSignals: z.array(preliminarySourceSignalSchema).min(1).max(30),
  entities: z.array(entityCandidateSchema).max(30),
  dates: z.array(dateCandidateSchema).max(20),
  topics: z.array(z.string().trim().min(1).max(160)).max(20),
  selectedFrameworkId: emailSecondaryFrameworkIdSchema.nullable(),
  selectedFrameworkVersionId: z.string().uuid().nullable(),
  visualStatus: z.enum([
    "not_available",
    "complete",
    "incomplete",
    "material_change",
    "unresolved",
  ]),
  relatedEvidenceCandidateIds: z.array(z.string().trim().min(1).max(200)).max(30),
  missingContext: z.array(shortTextSchema).max(10),
  humanReviewReasons: z.array(shortTextSchema).max(10),
}).strict().superRefine((output, context) => {
  const categorySet = new Set(output.categoryScores.map(({ category }) => category));
  if (categorySet.size !== EMAIL_PRELIMINARY_CATEGORIES.length) {
    context.addIssue({
      code: "custom",
      path: ["categoryScores"],
      message: "categoryScores must contain every category exactly once",
    });
  }
  const total = output.categoryScores.reduce(
    (sum, { probability }) => sum + probability,
    0,
  );
  if (Math.abs(total - 1) > 0.001) {
    context.addIssue({
      code: "custom",
      path: ["categoryScores"],
      message: "Category probabilities must sum to 1",
    });
  }
  if (new Set(output.secondaryCategories).size !== output.secondaryCategories.length) {
    context.addIssue({
      code: "custom",
      path: ["secondaryCategories"],
      message: "Secondary categories must be unique",
    });
  }
  if (output.secondaryCategories.includes(output.primaryCategory)) {
    context.addIssue({
      code: "custom",
      path: ["secondaryCategories"],
      message: "The primary category cannot also be a secondary category",
    });
  }

  const expectedFramework = output.primaryCategory === "unknown"
    ? null
    : output.primaryCategory.replaceAll("_", "-");
  if (output.selectedFrameworkId !== expectedFramework) {
    context.addIssue({
      code: "custom",
      path: ["selectedFrameworkId"],
      message: "Selected framework must match the primary category",
    });
  }
  if ((output.selectedFrameworkId === null) !== (output.selectedFrameworkVersionId === null)) {
    context.addIssue({
      code: "custom",
      path: ["selectedFrameworkVersionId"],
      message: "Framework ID and version ID must either both be present or both be null",
    });
  }

  const referenceIds = new Set(output.sourceReferences.map(({ referenceId }) => referenceId));
  const usedReferenceIds = [
    ...output.sourceSignals.flatMap(({ sourceReferenceId }) => sourceReferenceId ? [sourceReferenceId] : []),
    ...output.entities.flatMap(({ sourceReferenceIds }) => sourceReferenceIds),
    ...output.dates.flatMap(({ sourceReferenceIds }) => sourceReferenceIds),
  ];
  for (const referenceId of usedReferenceIds) {
    if (!referenceIds.has(referenceId)) {
      context.addIssue({
        code: "custom",
        path: ["sourceReferences"],
        message: `Referenced source ${referenceId} is not present`,
      });
    }
  }
});
export type EmailPreliminaryOutput = z.infer<typeof emailPreliminaryOutputSchema>;

const groundedFindingSchema = z.object({
  findingId: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  claim: boundedTextSchema,
  implication: boundedTextSchema,
  confidence: confidenceSchema,
  uncertainty: z.string().trim().min(1).max(1_000).nullable(),
  sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(20),
}).strict();
export type GroundedEmailFinding = z.infer<typeof groundedFindingSchema>;

const findingArraySchema = z.array(groundedFindingSchema).max(30);
const secondaryCommonShape = {
  contractVersion: z.literal(EMAIL_EVIDENCE_CONTRACT_VERSION),
  analysisRunId: z.string().uuid(),
  emailId: z.string().uuid(),
  sourceChecksum: checksumSchema,
  frameworkVersionId: z.string().uuid(),
  frameworkChecksum: checksumSchema,
  summary: boundedTextSchema,
  sourceReferences: z.array(pmmEvidenceSourceReferenceSchema).min(1).max(100),
  missingEvidence: z.array(shortTextSchema).max(20),
  contradictions: z.array(shortTextSchema).max(20),
  suggestedFollowUps: z.array(shortTextSchema).max(20),
} as const;

function validateFindingReferences(
  output: {
    sourceReferences: Array<{ referenceId: string }>;
    sections: Record<string, GroundedEmailFinding[]>;
  },
  context: z.RefinementCtx,
) {
  const referenceIds = new Set(output.sourceReferences.map(({ referenceId }) => referenceId));
  for (const [section, findings] of Object.entries(output.sections)) {
    for (const finding of findings) {
      for (const referenceId of finding.sourceReferenceIds) {
        if (!referenceIds.has(referenceId)) {
          context.addIssue({
            code: "custom",
            path: ["sections", section, finding.findingId, "sourceReferenceIds"],
            message: `Referenced source ${referenceId} is not present`,
          });
        }
      }
    }
  }
}

export const competitorCommunicationOutputSchema = z.object({
  ...secondaryCommonShape,
  category: z.literal("competitor_communication"),
  funnelStage: z.enum(["awareness", "consideration", "conversion", "retention", "expansion", "mixed", "unknown"]),
  sections: z.object({
    acquisitionTactics: findingArraySchema,
    offers: findingArraySchema,
    ctaAndConversionPath: findingArraySchema,
    personas: findingArraySchema,
    positioningAndMessaging: findingArraySchema,
    proofAndUrgency: findingArraySchema,
    featureAndProductDiscovery: findingArraySchema,
    campaignSequence: findingArraySchema,
    competitorNarrative: findingArraySchema,
    visualAndToneChange: findingArraySchema,
    implications: findingArraySchema,
    watchItems: findingArraySchema,
  }).strict(),
}).strict().superRefine(validateFindingReferences);

export const productCommunicationReferenceOutputSchema = z.object({
  ...secondaryCommonShape,
  category: z.literal("product_communication_reference"),
  lifecycleMoment: z.enum(["onboarding", "activation", "adoption", "retention", "expansion", "release", "education", "mixed", "unknown"]),
  sections: z.object({
    userJob: findingArraySchema,
    narrativeAndInformationArchitecture: findingArraySchema,
    ctaHierarchy: findingArraySchema,
    activationAdoptionRetentionMechanisms: findingArraySchema,
    reusableDesignAndMessagingPatterns: findingArraySchema,
    accessibilityAndResponsiveness: findingArraySchema,
    applicability: findingArraySchema,
    limitations: findingArraySchema,
    experiments: findingArraySchema,
    implications: findingArraySchema,
  }).strict(),
}).strict().superRefine(validateFindingReferences);

const governanceDeadlineSchema = z.object({
  label: z.string().trim().min(1).max(300),
  date: isoDateSchema,
  status: z.enum(["announced", "consultation", "effective", "expired", "uncertain"]),
  sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
}).strict();

export const governanceSourceOutputSchema = z.object({
  ...secondaryCommonShape,
  category: z.literal("governance_source"),
  authority: z.string().trim().min(1).max(300),
  jurisdictions: z.array(z.string().trim().min(1).max(160)).max(20),
  primacy: z.enum(["primary_authority", "delegated_authority", "industry_guidance", "commentary", "uncertain"]),
  documentType: z.enum(["law_or_regulation", "standard", "official_guidance", "consultation", "enforcement_notice", "policy_update", "commentary", "unknown"]),
  regulatoryStatus: z.enum(["obligation", "recommendation", "consultation", "announcement", "interpretation", "uncertain"]),
  deadlines: z.array(governanceDeadlineSchema).max(20),
  sections: z.object({
    affectedMarketsAndProducts: findingArraySchema,
    changedGuidance: findingArraySchema,
    obligationsAndRecommendations: findingArraySchema,
    implications: findingArraySchema,
    uncertainty: findingArraySchema,
    watchItems: findingArraySchema,
  }).strict(),
}).strict().superRefine((output, context) => {
  validateFindingReferences(output, context);
  const referenceIds = new Set(output.sourceReferences.map(({ referenceId }) => referenceId));
  for (const deadline of output.deadlines) {
    for (const referenceId of deadline.sourceReferenceIds) {
      if (!referenceIds.has(referenceId)) {
        context.addIssue({
          code: "custom",
          path: ["deadlines", deadline.label, "sourceReferenceIds"],
          message: `Referenced source ${referenceId} is not present`,
        });
      }
    }
  }
});

export const industrySignalOutputSchema = z.object({
  ...secondaryCommonShape,
  category: z.literal("industry_signal"),
  maturity: z.enum(["emerging", "developing", "established", "declining", "uncertain"]),
  horizon: z.enum(["now", "near_term", "mid_term", "long_term", "uncertain"]),
  sections: z.object({
    signal: findingArraySchema,
    drivers: findingArraySchema,
    affectedSegments: findingArraySchema,
    evidenceStrength: findingArraySchema,
    corroborationAndCounterSignals: findingArraySchema,
    adoptionVersusHype: findingArraySchema,
    connectedTrends: findingArraySchema,
    scenarios: findingArraySchema,
    implications: findingArraySchema,
    leadingIndicators: findingArraySchema,
    watchPlan: findingArraySchema,
  }).strict(),
}).strict().superRefine(validateFindingReferences);

const commercialAmountSchema = z.object({
  label: z.string().trim().min(1).max(240),
  amount: z.number().nonnegative(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  cadence: z.enum(["one_time", "monthly", "quarterly", "annual", "usage", "unspecified"]),
  sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
}).strict();

export const commercialOfferOutputSchema = z.object({
  ...secondaryCommonShape,
  category: z.literal("commercial_offer"),
  supplier: z.string().trim().min(1).max(300),
  validityEndDate: isoDateSchema.nullable(),
  quotedAmounts: z.array(commercialAmountSchema).max(30),
  sections: z.object({
    scope: findingArraySchema,
    deliverables: findingArraySchema,
    priceAndDiscount: findingArraySchema,
    terms: findingArraySchema,
    assumptions: findingArraySchema,
    exclusions: findingArraySchema,
    dependencies: findingArraySchema,
    risksAndGaps: findingArraySchema,
    negotiationPoints: findingArraySchema,
    comparisonDimensions: findingArraySchema,
    claimsToValidate: findingArraySchema,
    followUps: findingArraySchema,
  }).strict(),
}).strict().superRefine((output, context) => {
  validateFindingReferences(output, context);
  const referenceIds = new Set(output.sourceReferences.map(({ referenceId }) => referenceId));
  for (const amount of output.quotedAmounts) {
    for (const referenceId of amount.sourceReferenceIds) {
      if (!referenceIds.has(referenceId)) {
        context.addIssue({
          code: "custom",
          path: ["quotedAmounts", amount.label, "sourceReferenceIds"],
          message: `Referenced source ${referenceId} is not present`,
        });
      }
    }
  }
});

export const emailSecondaryAnalysisOutputSchema = z.discriminatedUnion(
  "category",
  [
    competitorCommunicationOutputSchema,
    productCommunicationReferenceOutputSchema,
    governanceSourceOutputSchema,
    industrySignalOutputSchema,
    commercialOfferOutputSchema,
  ],
);
export type EmailSecondaryAnalysisOutput = z.infer<
  typeof emailSecondaryAnalysisOutputSchema
>;

export const PMM_EVIDENCE_TYPES = [
  "market_signal",
  "positioning",
  "messaging",
  "customer_problem",
  "persona",
  "acquisition_tactic",
  "product_signal",
  "design_pattern",
  "governance_requirement",
  "commercial_term",
  "risk",
  "trend",
  "watch_item",
] as const;

export const pmmEvidenceEnvelopeSchema = z.object({
  contractVersion: z.literal(EMAIL_EVIDENCE_CONTRACT_VERSION),
  evidenceId: z.string().uuid(),
  ownerId: z.string().uuid(),
  emailId: z.string().uuid(),
  analysisRunId: z.string().uuid(),
  category: emailPreliminaryCategorySchema.exclude(["unknown"]),
  evidenceType: z.enum(PMM_EVIDENCE_TYPES),
  title: z.string().trim().min(1).max(240),
  claim: boundedTextSchema,
  claimNature: z.enum(["explicit", "inferred"]),
  implication: boundedTextSchema,
  confidence: confidenceSchema,
  novelty: z.enum(["new", "reinforces", "changes", "contradicts", "unknown"]),
  frameworkId: emailSecondaryFrameworkIdSchema,
  frameworkVersionId: z.string().uuid(),
  frameworkChecksum: checksumSchema,
  sourceChecksum: checksumSchema,
  sourceReferences: z.array(pmmEvidenceSourceReferenceSchema).min(1).max(50),
  claimSourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(20),
  entities: z.array(entityCandidateSchema).max(30),
  relationships: z.array(z.object({
    sourceEntity: z.string().trim().min(1).max(240),
    relationship: z.string().trim().min(1).max(160),
    targetEntity: z.string().trim().min(1).max(240),
    confidence: confidenceSchema,
    sourceReferenceIds: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
  }).strict()).max(30),
  tags: z.array(z.string().trim().min(1).max(120)).max(30),
  contradictions: z.array(shortTextSchema).max(20),
  missingEvidence: z.array(shortTextSchema).max(20),
  followUps: z.array(shortTextSchema).max(20),
  createdAt: isoDateTimeSchema,
}).strict().superRefine((envelope, context) => {
  const expectedFramework = envelope.category.replaceAll("_", "-");
  if (envelope.frameworkId !== expectedFramework) {
    context.addIssue({
      code: "custom",
      path: ["frameworkId"],
      message: "Framework must match the evidence category",
    });
  }
  const referenceIds = new Set(envelope.sourceReferences.map(({ referenceId }) => referenceId));
  for (const referenceId of [
    ...envelope.claimSourceReferenceIds,
    ...envelope.relationships.flatMap(({ sourceReferenceIds }) => sourceReferenceIds),
    ...envelope.entities.flatMap(({ sourceReferenceIds }) => sourceReferenceIds),
  ]) {
    if (!referenceIds.has(referenceId)) {
      context.addIssue({
        code: "custom",
        path: ["sourceReferences"],
        message: `Referenced source ${referenceId} is not present`,
      });
    }
  }
});
export type PmmEvidenceEnvelope = z.infer<typeof pmmEvidenceEnvelopeSchema>;

