import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const usageEvents = sqliteTable(
  "usage_events",
  {
    eventId: text("event_id").primaryKey(),
    occurredAt: text("occurred_at").notNull(),
    receivedAt: text("received_at").notNull(),
    module: text("module").notNull(),
    workflow: text("workflow").notNull(),
    task: text("task").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    environment: text("environment").notNull().default("production"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    toolCostUsd: real("tool_cost_usd").notNull().default(0),
    calculatedCostUsd: real("calculated_cost_usd"),
    providerReportedCostUsd: real("provider_reported_cost_usd"),
    confirmedCostUsd: real("confirmed_cost_usd"),
    costStatus: text("cost_status").notNull(),
    rateVersion: text("rate_version"),
    fxRateUsdSek: real("fx_rate_usd_sek"),
    calculationJson: text("calculation_json"),
    success: integer("success", { mode: "boolean" }),
    latencyMs: integer("latency_ms"),
    unresolvedReason: text("unresolved_reason"),
    metadataJson: text("metadata_json"),
  },
  (table) => [
    index("usage_occurred_at_idx").on(table.occurredAt),
    index("usage_provider_model_idx").on(table.provider, table.model),
    index("usage_module_workflow_idx").on(table.module, table.workflow),
    index("usage_cost_status_idx").on(table.costStatus),
  ],
);

export const rateCards = sqliteTable(
  "rate_cards",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    version: text("version").notNull().unique(),
    inputPerMillionUsd: real("input_per_million_usd").notNull().default(0),
    outputPerMillionUsd: real("output_per_million_usd").notNull().default(0),
    cachedInputPerMillionUsd: real("cached_input_per_million_usd").notNull().default(0),
    perRequestUsd: real("per_request_usd").notNull().default(0),
    effectiveFrom: text("effective_from").notNull(),
    effectiveTo: text("effective_to"),
    sourceUrl: text("source_url"),
    verifiedAt: text("verified_at"),
    status: text("status").notNull().default("active"),
  },
  (table) => [
    index("rates_lookup_idx").on(table.provider, table.model, table.effectiveFrom),
    index("rates_status_idx").on(table.status),
  ],
);

export const fixedCosts = sqliteTable(
  "fixed_costs",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    vendor: text("vendor").notNull(),
    module: text("module"),
    amountUsd: real("amount_usd").notNull(),
    cadence: text("cadence").notNull(),
    effectiveFrom: text("effective_from").notNull(),
    effectiveTo: text("effective_to"),
    allocationMethod: text("allocation_method").notNull().default("monthly"),
    status: text("status").notNull().default("active"),
  },
  (table) => [
    index("fixed_costs_effective_idx").on(table.effectiveFrom, table.effectiveTo),
  ],
);

export const costIssues = sqliteTable(
  "cost_issues",
  {
    id: text("id").primaryKey(),
    detectedAt: text("detected_at").notNull(),
    resolvedAt: text("resolved_at"),
    severity: text("severity").notNull(),
    issueType: text("issue_type").notNull(),
    component: text("component").notNull(),
    message: text("message").notNull(),
    eventId: text("event_id"),
    impactUsd: real("impact_usd"),
    status: text("status").notNull().default("open"),
    metadataJson: text("metadata_json"),
  },
  (table) => [
    index("issues_status_severity_idx").on(table.status, table.severity),
    index("issues_event_idx").on(table.eventId),
  ],
);
