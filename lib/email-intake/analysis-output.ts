import type {
  EmailIntakeAnalysisOutput,
  EmailIntakeConfidenceInference,
  EmailIntakeEvidenceObject,
  EmailIntakeEvidenceType,
  EmailIntakeKnowledgeGraphEdge,
  EmailIntakeKnowledgeGraphNode,
  EmailIntakePersonaInference,
  EmailIntakeRawExtraction,
} from "./types";

export const EMAIL_ANALYSIS_INSTRUCTION_VERSION = "email-ci-instructions-v3";
export const EMAIL_ANALYSIS_SCHEMA_VERSION = "email-ci-schema-v3";

export type EmailAnalysisSourceText = { body: string; note: string; comment: string };

const nullableString = { anyOf: [{ type: "string", maxLength: 1_000 }, { type: "null" }] } as const;
const confidence = { type: "number", minimum: 0, maximum: 1 } as const;
const shortStringArray = { type: "array", maxItems: 12, items: { type: "string", minLength: 1, maxLength: 120 } } as const;
const inferenceSchema = {
  type: "object",
  required: ["value", "confidence", "uncertainty"],
  additionalProperties: false,
  properties: { value: nullableString, confidence, uncertainty: nullableString },
} as const;
const personaSchema = {
  type: "object",
  required: ["name", "priority", "buyingRole", "confidence", "uncertainty"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 120 },
    priority: { type: "string", enum: ["primary", "secondary"] },
    buyingRole: nullableString,
    confidence,
    uncertainty: nullableString,
  },
} as const;

const campaignProperties = {
  campaignType: inferenceSchema,
  primaryObjective: inferenceSchema,
  secondaryObjective: inferenceSchema,
  targetAudience: inferenceSchema,
  expectedConversion: inferenceSchema,
  callToAction: inferenceSchema,
  businessStage: inferenceSchema,
  marketingMotion: inferenceSchema,
  expectedFollowUpSequence: inferenceSchema,
} as const;

const evidenceTypes: EmailIntakeEvidenceType[] = [
  "positioning_statement", "market_belief", "pain_point", "customer_problem",
  "differentiator", "competitive_claim", "product_signal", "feature_signal",
  "roadmap_hint", "strategic_theme", "partnership", "technology_mention",
  "compliance_mention", "ai_messaging", "pricing_signal", "geographic_expansion",
  "industry_focus", "hiring_signal", "organizational_change", "customer_reference",
];
const graphNodeTypes = ["company", "campaign", "product", "partner", "theme", "persona", "industry", "pain_point", "feature", "market_belief"] as const;
const narrativeChangeTypes = ["first_observation", "continuation", "new_theme", "reinforcement", "messaging_shift", "product_evolution", "strategic_pivot", "uncertain"] as const;

export const emailAnalysisOutputSchema = {
  type: "object",
  required: ["executiveBrief", "rawExtraction", "businessInterpretation", "evidenceObjects", "narrative", "knowledgeGraph"],
  additionalProperties: false,
  properties: {
    executiveBrief: {
      type: "object",
      required: ["whatHappened", "whyItMatters", "genuinelyNew", "whatToTrack", "strategySignal", "confidence", "uncertainty"],
      additionalProperties: false,
      properties: {
        whatHappened: { type: "string", minLength: 1, maxLength: 700 },
        whyItMatters: { type: "string", minLength: 1, maxLength: 700 },
        genuinelyNew: { type: "string", minLength: 1, maxLength: 700 },
        whatToTrack: { type: "array", maxItems: 6, items: { type: "string", minLength: 1, maxLength: 240 } },
        strategySignal: { type: "string", minLength: 1, maxLength: 700 },
        confidence,
        uncertainty: nullableString,
      },
    },
    rawExtraction: {
      type: "object",
      required: ["sender", "company", "campaignName", "subject", "publicationDate", "ctas", "links", "images", "presenters", "products", "brands", "partnerCompanies", "eventType", "contentFormat", "attachments"],
      additionalProperties: false,
      properties: {
        sender: nullableString, company: nullableString, campaignName: nullableString,
        subject: nullableString, publicationDate: nullableString,
        ctas: { type: "array", maxItems: 12, items: { type: "object", required: ["label", "url"], additionalProperties: false, properties: { label: { type: "string", minLength: 1, maxLength: 160 }, url: nullableString } } },
        links: { type: "array", maxItems: 30, items: { type: "object", required: ["label", "url", "trackedParameters"], additionalProperties: false, properties: { label: nullableString, url: { type: "string", minLength: 1, maxLength: 2_000 }, trackedParameters: shortStringArray } } },
        images: { type: "array", maxItems: 30, items: { type: "object", required: ["src", "alt"], additionalProperties: false, properties: { src: { type: "string", minLength: 1, maxLength: 2_000 }, alt: nullableString } } },
        presenters: shortStringArray, products: shortStringArray, brands: shortStringArray,
        partnerCompanies: shortStringArray, eventType: nullableString, contentFormat: nullableString,
        attachments: { type: "array", maxItems: 20, items: { type: "object", required: ["filename", "contentType", "byteSize"], additionalProperties: false, properties: { filename: { type: "string", minLength: 1, maxLength: 300 }, contentType: { type: "string", minLength: 1, maxLength: 160 }, byteSize: { type: "integer", minimum: 0 } } } },
      },
    },
    businessInterpretation: {
      type: "object",
      required: ["campaign", "funnelStage", "targetPersonas", "targetIndustries", "buyingCommittee", "customerMaturity", "businessGoals", "messagingStrategy", "positioningStrategy", "competitiveNarrative", "likelyInternalKpi"],
      additionalProperties: false,
      properties: {
        campaign: { type: "object", required: Object.keys(campaignProperties), additionalProperties: false, properties: campaignProperties },
        funnelStage: inferenceSchema,
        targetPersonas: { type: "array", maxItems: 12, items: personaSchema },
        targetIndustries: { type: "array", maxItems: 12, items: inferenceSchema },
        buyingCommittee: { type: "array", maxItems: 12, items: inferenceSchema },
        customerMaturity: inferenceSchema,
        businessGoals: { type: "array", maxItems: 12, items: inferenceSchema },
        messagingStrategy: inferenceSchema, positioningStrategy: inferenceSchema,
        competitiveNarrative: inferenceSchema, likelyInternalKpi: inferenceSchema,
      },
    },
    evidenceObjects: {
      type: "array", maxItems: 40,
      items: {
        type: "object",
        required: ["evidenceType", "normalizedTitle", "description", "supportingQuote", "confidence", "semanticTags", "sourceParagraph", "extractedEntities", "claimNature"],
        additionalProperties: false,
        properties: {
          evidenceType: { type: "string", enum: evidenceTypes },
          normalizedTitle: { type: "string", minLength: 1, maxLength: 180 },
          description: { type: "string", minLength: 1, maxLength: 800 },
          supportingQuote: { type: "string", minLength: 1, maxLength: 1_000 },
          confidence, semanticTags: shortStringArray,
          sourceParagraph: { type: "string", minLength: 1, maxLength: 2_000 },
          extractedEntities: shortStringArray,
          claimNature: { type: "string", enum: ["explicit", "inferred"] },
        },
      },
    },
    narrative: {
      type: "object",
      required: ["changeType", "whatChanged", "genuinelyNew", "reinforcedThemes", "priorEmailIds", "timeline", "confidence", "uncertainty"],
      additionalProperties: false,
      properties: {
        changeType: { type: "string", enum: narrativeChangeTypes },
        whatChanged: { type: "string", minLength: 1, maxLength: 1_000 },
        genuinelyNew: shortStringArray, reinforcedThemes: shortStringArray,
        priorEmailIds: shortStringArray,
        timeline: { type: "array", maxItems: 12, items: { type: "object", required: ["emailId", "date", "theme", "description"], additionalProperties: false, properties: { emailId: { type: "string", minLength: 1, maxLength: 120 }, date: nullableString, theme: { type: "string", minLength: 1, maxLength: 180 }, description: { type: "string", minLength: 1, maxLength: 500 } } } },
        confidence, uncertainty: nullableString,
      },
    },
    knowledgeGraph: {
      type: "object", required: ["nodes", "edges"], additionalProperties: false,
      properties: {
        nodes: { type: "array", maxItems: 50, items: { type: "object", required: ["id", "type", "label", "confidence"], additionalProperties: false, properties: { id: { type: "string", minLength: 1, maxLength: 120 }, type: { type: "string", enum: graphNodeTypes }, label: { type: "string", minLength: 1, maxLength: 180 }, confidence } } },
        edges: { type: "array", maxItems: 80, items: { type: "object", required: ["sourceId", "targetId", "relationship", "confidence", "evidenceQuote"], additionalProperties: false, properties: { sourceId: { type: "string", minLength: 1, maxLength: 120 }, targetId: { type: "string", minLength: 1, maxLength: 120 }, relationship: { type: "string", minLength: 1, maxLength: 120 }, confidence, evidenceQuote: nullableString } } },
      },
    },
  },
} as const;

// Layer 1: fast, low-reasoning extraction (executive brief + verbatim raw fields + business
// inference). Split from layer 2 so a single call never has to generate the full ~12k-token
// combined payload at once - production testing showed that single large structured-output
// call was the actual timeout bottleneck (output-generation time, not input size).
export const emailAnalysisPart1Schema = {
  type: "object",
  required: ["executiveBrief", "rawExtraction", "businessInterpretation"],
  additionalProperties: false,
  properties: {
    executiveBrief: emailAnalysisOutputSchema.properties.executiveBrief,
    rawExtraction: emailAnalysisOutputSchema.properties.rawExtraction,
    businessInterpretation: emailAnalysisOutputSchema.properties.businessInterpretation,
  },
} as const;

// Layer 2: evidence objects, narrative, and knowledge graph - the largest and slowest part of
// the output (up to 40 evidence objects and 50 nodes / 80 edges), each requiring exact-quote
// grounding against the email body. Runs after layer 1 and receives its output as context.
export const emailAnalysisPart2Schema = {
  type: "object",
  required: ["evidenceObjects", "narrative", "knowledgeGraph"],
  additionalProperties: false,
  properties: {
    evidenceObjects: emailAnalysisOutputSchema.properties.evidenceObjects,
    narrative: emailAnalysisOutputSchema.properties.narrative,
    knowledgeGraph: emailAnalysisOutputSchema.properties.knowledgeGraph,
  },
} as const;

export type EmailAnalysisPart1Output = Pick<EmailIntakeAnalysisOutput, "executiveBrief" | "rawExtraction" | "businessInterpretation">;
export type EmailAnalysisPart2Output = Pick<EmailIntakeAnalysisOutput, "evidenceObjects" | "narrative" | "knowledgeGraph">;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function string(value: unknown, nullable = false): string | null | undefined {
  if (value == null && nullable) return null;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function score(value: unknown) { return typeof value === "number" && value >= 0 && value <= 1 ? value : undefined; }
function stringArray(value: unknown, limit = 12): string[] | null {
  if (!Array.isArray(value)) return null;
  const result = value.slice(0, limit).map((item) => string(item));
  return result.some((item) => item === undefined) ? null : result as string[];
}
function inference(value: unknown): EmailIntakeConfidenceInference | null {
  const raw = object(value); if (!raw) return null;
  const inferredValue = string(raw.value, true); const inferredScore = score(raw.confidence); const uncertainty = string(raw.uncertainty, true);
  if (inferredValue === undefined || inferredScore === undefined || uncertainty === undefined) return null;
  return { value: inferredValue, confidence: inferredScore, uncertainty };
}
function inferenceArray(value: unknown): EmailIntakeConfidenceInference[] | null {
  if (!Array.isArray(value)) return null;
  const values = value.slice(0, 12).map(inference); return values.some((item) => !item) ? null : values as EmailIntakeConfidenceInference[];
}
function personas(value: unknown): EmailIntakePersonaInference[] | null {
  if (!Array.isArray(value)) return null;
  const result: EmailIntakePersonaInference[] = [];
  for (const item of value.slice(0, 12)) {
    const raw = object(item); if (!raw) return null;
    const name = string(raw.name); const buyingRole = string(raw.buyingRole, true); const confidenceValue = score(raw.confidence); const uncertainty = string(raw.uncertainty, true);
    if (!name || (raw.priority !== "primary" && raw.priority !== "secondary") || buyingRole === undefined || confidenceValue === undefined || uncertainty === undefined) return null;
    result.push({ name, priority: raw.priority, buyingRole, confidence: confidenceValue, uncertainty });
  }
  return result;
}
function exactQuote(quote: string, body: string) { return quote.length > 0 && body.includes(quote); }

function validateRawExtraction(value: unknown): EmailIntakeRawExtraction | null {
  const raw = object(value); if (!raw) return null;
  for (const key of ["sender", "company", "campaignName", "subject", "publicationDate", "eventType", "contentFormat"]) if (string(raw[key], true) === undefined) return null;
  const simpleArrays = ["presenters", "products", "brands", "partnerCompanies"] as const;
  for (const key of simpleArrays) if (!stringArray(raw[key])) return null;
  if (!Array.isArray(raw.ctas) || !Array.isArray(raw.links) || !Array.isArray(raw.images) || !Array.isArray(raw.attachments)) return null;
  const ctas: EmailIntakeRawExtraction["ctas"] = [];
  for (const item of raw.ctas.slice(0, 12)) { const row = object(item); const label = row && string(row.label); const url = row && string(row.url, true); if (!row || !label || url === undefined) return null; ctas.push({ label, url }); }
  const links: EmailIntakeRawExtraction["links"] = [];
  for (const item of raw.links.slice(0, 30)) { const row = object(item); const label = row && string(row.label, true); const url = row && string(row.url); const trackedParameters = row && stringArray(row.trackedParameters); if (!row || label === undefined || !url || !trackedParameters) return null; links.push({ label, url, trackedParameters }); }
  const images: EmailIntakeRawExtraction["images"] = [];
  for (const item of raw.images.slice(0, 30)) { const row = object(item); const src = row && string(row.src); const alt = row && string(row.alt, true); if (!row || !src || alt === undefined) return null; images.push({ src, alt }); }
  const attachments: EmailIntakeRawExtraction["attachments"] = [];
  for (const item of raw.attachments.slice(0, 20)) { const row = object(item); const filename = row && string(row.filename); const contentType = row && string(row.contentType); if (!row || !filename || !contentType || typeof row.byteSize !== "number" || !Number.isInteger(row.byteSize) || row.byteSize < 0) return null; attachments.push({ filename, contentType, byteSize: row.byteSize }); }
  return {
    sender: string(raw.sender, true)!, company: string(raw.company, true)!, campaignName: string(raw.campaignName, true)!, subject: string(raw.subject, true)!, publicationDate: string(raw.publicationDate, true)!,
    ctas, links, images, presenters: stringArray(raw.presenters)!, products: stringArray(raw.products)!, brands: stringArray(raw.brands)!, partnerCompanies: stringArray(raw.partnerCompanies)!, eventType: string(raw.eventType, true)!, contentFormat: string(raw.contentFormat, true)!, attachments,
  };
}

export function validateEmailAnalysisPart1(value: unknown): EmailAnalysisPart1Output | null {
  const candidate = object(value); if (!candidate) return null;
  const executive = object(candidate.executiveBrief); const business = object(candidate.businessInterpretation); const campaign = business && object(business.campaign);
  const rawExtraction = validateRawExtraction(candidate.rawExtraction);
  if (!executive || !business || !campaign || !rawExtraction) return null;
  const whatHappened = string(executive.whatHappened); const whyItMatters = string(executive.whyItMatters); const genuinelyNewBrief = string(executive.genuinelyNew); const whatToTrack = stringArray(executive.whatToTrack, 6); const strategySignal = string(executive.strategySignal); const executiveConfidence = score(executive.confidence); const executiveUncertainty = string(executive.uncertainty, true);
  if (!whatHappened || !whyItMatters || !genuinelyNewBrief || !whatToTrack || !strategySignal || executiveConfidence === undefined || executiveUncertainty === undefined) return null;
  const campaignResult: Record<string, EmailIntakeConfidenceInference> = {};
  for (const key of Object.keys(campaignProperties)) { const parsed = inference(campaign[key]); if (!parsed) return null; campaignResult[key] = parsed; }
  const funnelStage = inference(business.funnelStage); const targetPersonas = personas(business.targetPersonas); const targetIndustries = inferenceArray(business.targetIndustries); const buyingCommittee = inferenceArray(business.buyingCommittee); const customerMaturity = inference(business.customerMaturity); const businessGoals = inferenceArray(business.businessGoals); const messagingStrategy = inference(business.messagingStrategy); const positioningStrategy = inference(business.positioningStrategy); const competitiveNarrative = inference(business.competitiveNarrative); const likelyInternalKpi = inference(business.likelyInternalKpi);
  if (!funnelStage || !targetPersonas || !targetIndustries || !buyingCommittee || !customerMaturity || !businessGoals || !messagingStrategy || !positioningStrategy || !competitiveNarrative || !likelyInternalKpi) return null;
  return {
    executiveBrief: { whatHappened, whyItMatters, genuinelyNew: genuinelyNewBrief, whatToTrack, strategySignal, confidence: executiveConfidence, uncertainty: executiveUncertainty }, rawExtraction,
    businessInterpretation: { campaign: campaignResult as unknown as EmailIntakeAnalysisOutput["businessInterpretation"]["campaign"], funnelStage, targetPersonas, targetIndustries, buyingCommittee, customerMaturity, businessGoals, messagingStrategy, positioningStrategy, competitiveNarrative, likelyInternalKpi },
  };
}

export function validateEmailAnalysisPart2(value: unknown, sources: EmailAnalysisSourceText): EmailAnalysisPart2Output | null {
  const candidate = object(value); if (!candidate) return null;
  const narrative = object(candidate.narrative); const graph = object(candidate.knowledgeGraph);
  if (!narrative || !graph || !Array.isArray(candidate.evidenceObjects)) return null;
  const evidenceObjects: EmailIntakeEvidenceObject[] = [];
  for (const item of candidate.evidenceObjects.slice(0, 40)) {
    const raw = object(item); if (!raw) return null;
    const normalizedTitle = string(raw.normalizedTitle); const description = string(raw.description); const supportingQuote = string(raw.supportingQuote); const sourceParagraph = string(raw.sourceParagraph); const confidenceValue = score(raw.confidence); const semanticTags = stringArray(raw.semanticTags); const extractedEntities = stringArray(raw.extractedEntities);
    if (!evidenceTypes.includes(raw.evidenceType as EmailIntakeEvidenceType) || !normalizedTitle || !description || !supportingQuote || !sourceParagraph || confidenceValue === undefined || !semanticTags || !extractedEntities || (raw.claimNature !== "explicit" && raw.claimNature !== "inferred") || !exactQuote(supportingQuote, sources.body) || !exactQuote(sourceParagraph, sources.body)) return null;
    evidenceObjects.push({ evidenceType: raw.evidenceType as EmailIntakeEvidenceType, normalizedTitle, description, supportingQuote, confidence: confidenceValue, semanticTags, sourceParagraph, extractedEntities, claimNature: raw.claimNature });
  }
  const changeType = narrative.changeType as EmailIntakeAnalysisOutput["narrative"]["changeType"]; const whatChanged = string(narrative.whatChanged); const genuinelyNew = stringArray(narrative.genuinelyNew); const reinforcedThemes = stringArray(narrative.reinforcedThemes); const priorEmailIds = stringArray(narrative.priorEmailIds); const narrativeConfidence = score(narrative.confidence); const narrativeUncertainty = string(narrative.uncertainty, true);
  if (!narrativeChangeTypes.includes(changeType) || !whatChanged || !genuinelyNew || !reinforcedThemes || !priorEmailIds || !Array.isArray(narrative.timeline) || narrativeConfidence === undefined || narrativeUncertainty === undefined) return null;
  const allowedTimelineIds = new Set([...priorEmailIds]);
  const timeline: EmailIntakeAnalysisOutput["narrative"]["timeline"] = [];
  for (const item of narrative.timeline.slice(0, 12)) { const raw = object(item); const emailId = raw && string(raw.emailId); const date = raw && string(raw.date, true); const theme = raw && string(raw.theme); const description = raw && string(raw.description); if (!raw || !emailId || date === undefined || !theme || !description || (emailId !== "current" && !allowedTimelineIds.has(emailId))) return null; timeline.push({ emailId, date, theme, description }); }
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return null;
  const nodes: EmailIntakeKnowledgeGraphNode[] = [];
  for (const item of graph.nodes.slice(0, 50)) { const raw = object(item); const id = raw && string(raw.id); const label = raw && string(raw.label); const confidenceValue = raw ? score(raw.confidence) : undefined; if (!raw || !id || !label || !graphNodeTypes.includes(raw.type as typeof graphNodeTypes[number]) || confidenceValue === undefined || nodes.some((node) => node.id === id)) return null; nodes.push({ id, type: raw.type as EmailIntakeKnowledgeGraphNode["type"], label, confidence: confidenceValue }); }
  const nodeIds = new Set(nodes.map((node) => node.id)); const edges: EmailIntakeKnowledgeGraphEdge[] = [];
  for (const item of graph.edges.slice(0, 80)) { const raw = object(item); const sourceId = raw && string(raw.sourceId); const targetId = raw && string(raw.targetId); const relationship = raw && string(raw.relationship); const confidenceValue = raw ? score(raw.confidence) : undefined; const evidenceQuote = raw && string(raw.evidenceQuote, true); if (!raw || !sourceId || !targetId || !relationship || confidenceValue === undefined || evidenceQuote === undefined || !nodeIds.has(sourceId) || !nodeIds.has(targetId) || (evidenceQuote && !exactQuote(evidenceQuote, sources.body))) return null; edges.push({ sourceId, targetId, relationship, confidence: confidenceValue, evidenceQuote }); }
  return {
    evidenceObjects, narrative: { changeType, whatChanged, genuinelyNew, reinforcedThemes, priorEmailIds, timeline, confidence: narrativeConfidence, uncertainty: narrativeUncertainty }, knowledgeGraph: { nodes, edges },
  };
}

// Preserved as a combined validator (both parts must be present in the same object) for callers
// that already have a full merged output - e.g. tests, and regenerateEmailAnalysis after it
// merges the two layer results.
export function validateEmailAnalysisOutput(value: unknown, sources: EmailAnalysisSourceText): EmailIntakeAnalysisOutput | null {
  const part1 = validateEmailAnalysisPart1(value);
  const part2 = validateEmailAnalysisPart2(value, sources);
  if (!part1 || !part2) return null;
  return { ...part1, ...part2 };
}

const PART_RETRY_POLICY = { maxTotalAttempts: 2, maxAttemptsPerModel: 1, maxDistinctModels: 2, allowSameModelRetry: false, allowFallbackModel: true, preferFallbackOnTimeout: true } as const;

// maxLatencyMs matches the "high" quality tier's own cap (see routing-policy.ts) - the same
// budget competitive-intelligence analysis already uses for comparable structured-extraction
// complexity. Splitting the call in two means each half needs meaningfully less of that budget
// in practice, but the ceiling is kept generous rather than tight, since a slow provider attempt
// should get a real chance to finish instead of being cut off arbitrarily.
export function buildEmailAnalysisPart1TaskOptions() {
  return {
    outputFormat: "structured" as const, outputSchema: emailAnalysisPart1Schema,
    qualityTier: "high" as const, expectedOutputTokens: 4_000,
    latencyPreference: "background" as const, dataSensitivity: "confidential" as const,
    requiresJsonSchema: true, maxCostUsd: 0.1, maxLatencyMs: 240_000,
    retryPolicyOverride: PART_RETRY_POLICY,
    validation: {
      schema: emailAnalysisPart1Schema,
      requiredFields: ["executiveBrief", "rawExtraction", "businessInterpretation"], requireNonEmpty: true,
      customValidator: (output: unknown) => ({ passed: validateEmailAnalysisPart1(output) !== null, message: "Raw extraction fields must be present (nullable where unknown) and every inference must carry bounded confidence and uncertainty." }),
    },
  };
}

export function buildEmailAnalysisPart2TaskOptions(sources: EmailAnalysisSourceText) {
  return {
    outputFormat: "structured" as const, outputSchema: emailAnalysisPart2Schema,
    qualityTier: "high" as const, expectedOutputTokens: 8_000,
    latencyPreference: "background" as const, dataSensitivity: "confidential" as const,
    requiresJsonSchema: true, maxCostUsd: 0.15, maxLatencyMs: 240_000,
    retryPolicyOverride: PART_RETRY_POLICY,
    validation: {
      schema: emailAnalysisPart2Schema,
      requiredFields: ["evidenceObjects", "narrative", "knowledgeGraph"], requireNonEmpty: true,
      customValidator: (output: unknown) => ({ passed: validateEmailAnalysisPart2(output, sources) !== null, message: "Competitive evidence and graph citations must quote exact current-email body text." }),
    },
  };
}
