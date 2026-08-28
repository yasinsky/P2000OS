import type { Issue, RateDefinition, UsageEvent } from "./types";

export const exchangeRate = {
  rate: 9.42,
  effectiveDate: "2026-07-16",
  source: "Manual finance reference",
  importedAt: "2026-07-16T08:00:00Z",
};

export const rates: RateDefinition[] = [
  {
    id: "rate-openai-mini-2026-06",
    provider: "openai",
    providerName: "OpenAI",
    model: "gpt-5-mini",
    name: "GPT-5 mini",
    billingUnit: "per million tokens",
    inputRate: 0.25,
    cachedInputRate: 0.025,
    outputRate: 2,
    reasoningRate: 2,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-06-01",
    effectiveTo: null,
    sourceUrl: "https://platform.openai.com/docs/pricing",
    sourceNote: "Seeded reference rate — verify against provider before production use.",
    sourceType: "verified",
    lastVerifiedAt: "2026-07-15",
    status: "active",
  },
  {
    id: "rate-openai-41-mini-2026-06",
    provider: "openai",
    providerName: "OpenAI",
    model: "gpt-4.1-mini",
    name: "GPT-4.1 mini",
    billingUnit: "per million tokens",
    inputRate: 0.4,
    cachedInputRate: 0.1,
    outputRate: 1.6,
    reasoningRate: 0,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-06-01",
    effectiveTo: null,
    sourceUrl: "https://platform.openai.com/docs/pricing",
    sourceNote: "Seeded reference rate — verify against provider before production use.",
    sourceType: "verified",
    lastVerifiedAt: "2026-07-15",
    status: "active",
  },
  {
    id: "rate-anthropic-sonnet-2026-06",
    provider: "anthropic",
    providerName: "Anthropic",
    model: "claude-sonnet-4-5",
    name: "Claude Sonnet 4.5",
    billingUnit: "per million tokens",
    inputRate: 3,
    cachedInputRate: 0.3,
    outputRate: 15,
    reasoningRate: 15,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-06-01",
    effectiveTo: null,
    sourceUrl: "https://docs.anthropic.com/en/docs/about-claude/pricing",
    sourceNote: "Seeded reference rate — verify against provider before production use.",
    sourceType: "verified",
    lastVerifiedAt: "2026-07-14",
    status: "active",
  },
  {
    id: "rate-anthropic-haiku-2026-06",
    provider: "anthropic",
    providerName: "Anthropic",
    model: "claude-haiku-4-5",
    name: "Claude Haiku 4.5",
    billingUnit: "per million tokens",
    inputRate: 1,
    cachedInputRate: 0.1,
    outputRate: 5,
    reasoningRate: 0,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-06-01",
    effectiveTo: null,
    sourceUrl: "https://docs.anthropic.com/en/docs/about-claude/pricing",
    sourceNote: "Seeded reference rate — verify against provider before production use.",
    sourceType: "imported",
    lastVerifiedAt: "2026-07-14",
    status: "active",
  },
  {
    id: "rate-google-flash-2026-06",
    provider: "google",
    providerName: "Google Gemini",
    model: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    billingUnit: "per million tokens",
    inputRate: 0.3,
    cachedInputRate: 0.075,
    outputRate: 2.5,
    reasoningRate: 2.5,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-06-01",
    effectiveTo: null,
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    sourceNote: "Seeded reference rate — verify against provider before production use.",
    sourceType: "manual",
    lastVerifiedAt: "2026-07-11",
    status: "active",
  },
  {
    id: "rate-firecrawl-search-2026-07",
    provider: "firecrawl",
    providerName: "Firecrawl",
    model: "firecrawl-search",
    name: "Search requests",
    billingUnit: "per search",
    inputRate: 0,
    cachedInputRate: 0,
    outputRate: 0,
    reasoningRate: 0,
    unitRate: 0.01,
    currency: "USD",
    effectiveFrom: "2026-07-01",
    effectiveTo: null,
    sourceUrl: "https://www.firecrawl.dev/pricing",
    sourceNote: "Manual rate based on the current PMM OS plan.",
    sourceType: "manual",
    lastVerifiedAt: "2026-07-10",
    status: "active",
  },
  {
    id: "rate-firecrawl-scrape-2026-08",
    provider: "firecrawl",
    providerName: "Firecrawl",
    model: "firecrawl-scrape",
    name: "Firecrawl Scrape",
    billingUnit: "per credit",
    inputRate: 0,
    cachedInputRate: 0,
    outputRate: 0,
    reasoningRate: 0,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-08-17",
    effectiveTo: null,
    sourceUrl: "https://docs.firecrawl.dev/features/scrape",
    sourceNote: "Usage credits are tracked; monetary valuation is intentionally disabled for now.",
    sourceType: "manual",
    lastVerifiedAt: "2026-08-17",
    status: "active",
  },
  {
    id: "rate-tavily-search-advanced-2026-08",
    provider: "tavily",
    providerName: "Tavily",
    model: "tavily-search-advanced",
    name: "Tavily Search · Advanced",
    billingUnit: "per credit",
    inputRate: 0,
    cachedInputRate: 0,
    outputRate: 0,
    reasoningRate: 0,
    unitRate: 0,
    currency: "USD",
    effectiveFrom: "2026-08-17",
    effectiveTo: null,
    sourceUrl: "https://docs.tavily.com/documentation/api-credits",
    sourceNote: "Usage credits are tracked; monetary valuation is intentionally disabled for now.",
    sourceType: "manual",
    lastVerifiedAt: "2026-08-17",
    status: "active",
  },
];

const workflows = [
  ["daily-competitor-scan", "classify-page-change", "competitor-intelligence", "openai", "OpenAI", "gpt-5-mini"],
  ["daily-competitor-brief", "strategic-analysis", "brief-generation", "anthropic", "Anthropic", "claude-sonnet-4-5"],
  ["release-monitor", "summarize-release", "monitoring", "google", "Google Gemini", "gemini-2.5-flash"],
  ["customer-brief", "extract-signals", "brief-generation", "openai", "OpenAI", "gpt-4.1-mini"],
] as const;

function seededEvent(dayOffset: number, sequence: number): UsageEvent {
  const date = new Date(Date.UTC(2026, 6, 19 - dayOffset, 8 + (sequence % 8), 14, 0));
  const [workflow, task, module, provider, providerName, model] = workflows[sequence % workflows.length];
  const failed = sequence === 5 || sequence === 28 || sequence === 47;
  const inputTokens = 8_200 + ((sequence * 3_713) % 42_000);
  const cachedInputTokens = Math.floor(inputTokens * (0.28 + (sequence % 3) * 0.11));
  const outputTokens = 1_100 + ((sequence * 719) % 6_200);
  const baseCost = provider === "anthropic" ? 0.55 + (sequence % 8) * 0.14 : 0.16 + (sequence % 7) * 0.07;
  const estimatedCostUsd = failed ? Math.max(0.03, baseCost * 0.16) : baseCost;
  const id = `evt-${String(sequence + 1).padStart(4, "0")}`;
  return {
    id,
    externalEventId: `evt_pmm_${String(sequence + 1).padStart(6, "0")}`,
    timestamp: date.toISOString(),
    receivedAt: date.toISOString(),
    project: "pmm-os",
    projectName: "PMM OS",
    module,
    workflow,
    task,
    provider,
    providerName,
    model,
    environment: sequence % 5 === 0 ? "test" : "development",
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens: provider === "anthropic" ? Math.floor(outputTokens * 0.3) : 0,
    toolCalls: sequence % 4,
    pageCount: 0,
    searchCount: 0,
    creditCount: 0,
    browserMinutes: 0,
    latencyMs: 980 + ((sequence * 443) % 5_600),
    retryCount: failed ? 2 : sequence % 11 === 0 ? 1 : 0,
    status: failed ? "failed" : "success",
    requestId: `req_${String(sequence + 1).padStart(7, "0")}`,
    traceId: `trace-${workflow}-${Math.floor(sequence / 3) + 1}`,
    promptVersion: `${task}-v${1 + (sequence % 3)}`,
    estimatedCostUsd,
    estimatedCostSek: dayOffset === 12 ? null : estimatedCostUsd * exchangeRate.rate,
    confirmedCostUsd: sequence % 9 === 0 && !failed ? estimatedCostUsd * 0.99 : null,
    calculationStatus: "estimated",
    sourceType: sequence % 9 === 0 ? "provider-reported" : "estimated",
    rateVersionId: rates.find((rate) => rate.provider === provider && rate.model === model)?.id ?? null,
    rateLabel: rates.find((rate) => rate.provider === provider && rate.model === model)?.name ?? null,
    rateEffectiveDate: "2026-06-01",
    rateSource: "Provider pricing page",
    errorMessage: failed ? "Provider request timed out after 12 seconds" : null,
    duplicated: sequence === 31,
    warnings: dayOffset === 12 ? ["No exchange rate was available for this date"] : sequence === 31 ? ["Possible duplicate external event ID"] : [],
    metadata: { customer_id: "internal-test-user", competitor_id: ["notion", "linear", "canva"][sequence % 3], release_version: `0.${6 + (sequence % 4)}.${sequence % 10}` },
    rawUsage: { source: "provider_response", token_details_complete: !failed },
  };
}

export const usageEvents: UsageEvent[] = Array.from({ length: 60 }, (_, index) => seededEvent(index % 30, index)).sort(
  (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
);

usageEvents.splice(4, 0, {
  ...seededEvent(0, 80),
  id: "evt-unknown-model",
  externalEventId: "evt_pmm_unknown_001",
  model: "provider-model-id",
  rateVersionId: null,
  rateLabel: null,
  rateEffectiveDate: null,
  rateSource: null,
  estimatedCostUsd: null,
  estimatedCostSek: null,
  calculationStatus: "unresolved",
  warnings: ["Unknown model", "No matching rate definition"],
});

export const issues: Issue[] = [
  { id: "issue-001", severity: "high", type: "missing rate", title: "Unknown OpenAI model has no current rate", description: "One event was saved, but its cost could not be calculated.", provider: "OpenAI", workflow: "daily-competitor-scan", eventId: "evt-unknown-model", detectedAt: "2026-07-19T13:21:00Z", status: "open", suggestedAction: "Map provider-model-id to a model and create a rate version effective on or before the event.", technicalDetails: "rate_lookup: no_match; model=provider-model-id" },
  { id: "issue-002", severity: "high", type: "provider timeout", title: "Three recent provider requests timed out", description: "The daily brief workflow has a 6.4% failure rate today.", provider: "Anthropic", workflow: "daily-competitor-brief", eventId: "evt-0006", detectedAt: "2026-07-19T12:48:00Z", status: "acknowledged", suggestedAction: "Review the provider status and keep the current two-retry limit.", technicalDetails: "timeout_ms=12000; attempts=3" },
  { id: "issue-003", severity: "medium", type: "duplicate event", title: "Possible duplicate usage event", description: "Two records share the same external event identifier.", provider: "OpenAI", workflow: "customer-brief", eventId: "evt-0032", detectedAt: "2026-07-18T17:02:00Z", status: "open", suggestedAction: "Confirm the PMM OS retry path reuses the original external_event_id.", technicalDetails: "unique_key_conflict captured during import" },
  { id: "issue-004", severity: "medium", type: "currency conversion unavailable", title: "SEK conversion missing for one usage date", description: "USD cost is stored, but no USD/SEK rate was effective for the event date.", provider: "—", workflow: "release-monitor", eventId: "evt-0025", detectedAt: "2026-07-07T09:18:00Z", status: "open", suggestedAction: "Add a manual USD/SEK exchange rate effective 2026-07-07.", technicalDetails: "exchange_rate_lookup: no_match" },
  { id: "issue-005", severity: "low", type: "stale data", title: "Firecrawl rate verification is 9 days old", description: "The configured rate is still active but should be rechecked.", provider: "Firecrawl", workflow: "daily-competitor-scan", eventId: null, detectedAt: "2026-07-19T08:00:00Z", status: "open", suggestedAction: "Verify the search unit price and mark the rate as checked.", technicalDetails: "freshness_threshold_days=7; age_days=9" },
];

export const subscriptions = [
  { name: "Cursor Business", provider: "Cursor", purpose: "Coding assistant for PMM OS development", category: "Development tooling", monthlyCost: 40, currency: "USD", renewalDate: "2026-08-01", status: "active", environment: "development", classification: "development expense" },
  { name: "Vercel Pro", provider: "Vercel", purpose: "Preview and production hosting", category: "Hosting", monthlyCost: 20, currency: "USD", renewalDate: "2026-08-08", status: "active", environment: "shared", classification: "shared expense" },
];

export const budget = { amount: 100, currency: "USD", thresholds: [50, 75, 90, 100] };

export const dailySpend = Array.from({ length: 19 }, (_, index) => {
  const day = index + 1;
  const total = usageEvents
    .filter((event) => new Date(event.timestamp).getUTCMonth() === 6 && new Date(event.timestamp).getUTCDate() === day)
    .reduce((sum, event) => sum + (event.estimatedCostUsd ?? 0), 0);
  return { label: `${day} Jul`, value: Number(total.toFixed(2)) };
});

export const spendThisMonth = usageEvents
  .filter((event) => new Date(event.timestamp) >= new Date("2026-07-01T00:00:00Z"))
  .reduce((sum, event) => sum + (event.estimatedCostUsd ?? 0), 0);
