export type SourceType = "estimated" | "provider-reported" | "confirmed" | "manual";
export type EventStatus = "success" | "failed" | "partial";

export type UsageEvent = {
  id: string;
  externalEventId: string;
  timestamp: string;
  project: string;
  projectName: string;
  module: string;
  workflow: string;
  workflowLabel?: string;
  task: string;
  provider: string;
  providerName: string;
  providerLogoUrl?: string | null;
  model: string;
  environment: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  toolCalls: number;
  pageCount: number;
  searchCount: number;
  creditCount: number;
  browserMinutes: number;
  latencyMs: number | null;
  retryCount: number;
  status: EventStatus;
  receivedAt: string;
  requestId: string | null;
  traceId: string | null;
  promptVersion: string | null;
  estimatedCostUsd: number | null;
  estimatedCostSek: number | null;
  confirmedCostUsd: number | null;
  providerReportedCostUsd?: number | null;
  calculationStatus: "estimated" | "confirmed" | "unresolved";
  sourceType: SourceType;
  rateVersionId: string | null;
  rateLabel: string | null;
  rateEffectiveDate: string | null;
  rateSource: string | null;
  errorMessage: string | null;
  duplicated: boolean;
  warnings: string[];
  metadata: Record<string, string>;
  rawUsage: Record<string, unknown>;
};

export type RateDefinition = {
  id: string;
  provider: string;
  providerName: string;
  providerStatus?: string;
  providerLogoUrl?: string | null;
  model: string;
  name: string;
  billingUnit: string;
  inputRate: number;
  cachedInputRate: number;
  outputRate: number;
  reasoningRate: number;
  unitRate: number;
  currency: "USD" | "SEK";
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceUrl: string;
  sourceNote: string;
  sourceType: "manual" | "imported" | "estimated" | "verified";
  lastVerifiedAt: string;
  status: "active" | "expired" | "draft";
};

export type Issue = {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  type: string;
  title: string;
  description: string;
  provider: string;
  workflow: string;
  eventId: string | null;
  eventTimestamp?: string | null;
  model?: string | null;
  detectedAt: string;
  occurrenceCount?: number;
  linkedEvents?: Array<{
    id: string;
    timestamp: string;
    model: string;
  }>;
  status: "open" | "acknowledged" | "resolved" | "ignored";
  suggestedAction: string;
  technicalDetails: string;
};

export type Subscription = {
  id: string;
  name: string;
  provider: string | null;
  providerLogoUrl?: string | null;
  purpose: string;
  category: string;
  monthlyCost: number;
  currency: string;
  billingFrequency: string;
  startDate: string;
  renewalDate: string | null;
  status: string;
  environment: string;
  classification: string;
};

export type Budget = {
  amount: number;
  currency: string;
  thresholds: number[];
  activeFrom: string;
  activeTo: string | null;
};

export type ExchangeRate = {
  rate: number;
  effectiveDate: string;
  source: string;
  importedAt: string;
};
