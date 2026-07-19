import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
};

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  ...timestamps,
});

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  providerType: text("provider_type").notNull(),
  websiteUrl: text("website_url"),
  status: text("status").notNull().default("active"),
  notes: text("notes"),
  ...timestamps,
});

export const models = sqliteTable("models", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  providerModelId: text("provider_model_id").notNull(),
  displayName: text("display_name").notNull(),
  category: text("category").notNull(),
  status: text("status").notNull().default("active"),
  ...timestamps,
}, (table) => [uniqueIndex("models_provider_model_idx").on(table.providerId, table.providerModelId)]);

export const rateVersions = sqliteTable("rate_versions", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  modelId: text("model_id").references(() => models.id),
  productName: text("product_name").notNull(),
  billingUnit: text("billing_unit").notNull(),
  currency: text("currency").notNull().default("USD"),
  inputRate: integer("input_rate_micros"),
  cachedInputRate: integer("cached_input_rate_micros"),
  outputRate: integer("output_rate_micros"),
  reasoningRate: integer("reasoning_rate_micros"),
  unitRate: integer("unit_rate_micros"),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to"),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  sourceType: text("source_type").notNull(),
  lastVerifiedAt: text("last_verified_at").notNull(),
  status: text("status").notNull().default("verified"),
  ...timestamps,
}, (table) => [index("rates_lookup_idx").on(table.providerId, table.modelId, table.effectiveFrom)]);

export const exchangeRates = sqliteTable("exchange_rates", {
  id: text("id").primaryKey(),
  baseCurrency: text("base_currency").notNull(),
  quoteCurrency: text("quote_currency").notNull(),
  rateMillionths: integer("rate_millionths").notNull(),
  effectiveDate: text("effective_date").notNull(),
  source: text("source").notNull(),
  sourceUrl: text("source_url"),
  importedAt: text("imported_at").notNull(),
});

export const usageEvents = sqliteTable("usage_events", {
  id: text("id").primaryKey(),
  externalEventId: text("external_event_id").notNull().unique(),
  timestamp: text("timestamp").notNull(),
  receivedAt: text("received_at").notNull(),
  projectId: text("project_id").notNull().references(() => projects.id),
  module: text("module").notNull(),
  workflow: text("workflow").notNull(),
  task: text("task").notNull(),
  providerId: text("provider_id").notNull().references(() => providers.id),
  modelId: text("model_id").references(() => models.id),
  modelName: text("model_name").notNull(),
  environment: text("environment").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  reasoningTokens: integer("reasoning_tokens").notNull().default(0),
  imageUnits: integer("image_units").notNull().default(0),
  audioUnits: integer("audio_units").notNull().default(0),
  toolCalls: integer("tool_calls").notNull().default(0),
  pageCount: integer("page_count").notNull().default(0),
  searchCount: integer("search_count").notNull().default(0),
  browserMinutes: real("browser_minutes").notNull().default(0),
  latencyMs: integer("latency_ms"),
  retryCount: integer("retry_count").notNull().default(0),
  status: text("status").notNull(),
  requestId: text("request_id"),
  traceId: text("trace_id"),
  promptVersion: text("prompt_version"),
  estimatedCostUsdMicros: integer("estimated_cost_usd_micros"),
  estimatedCostSekMicros: integer("estimated_cost_sek_micros"),
  confirmedCostUsdMicros: integer("confirmed_cost_usd_micros"),
  confirmedCostSekMicros: integer("confirmed_cost_sek_micros"),
  rateVersionId: text("rate_version_id").references(() => rateVersions.id),
  calculationStatus: text("calculation_status").notNull(),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  rawUsageJson: text("raw_usage_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("usage_timestamp_idx").on(table.timestamp), index("usage_workflow_idx").on(table.workflow)]);

export const subscriptions = sqliteTable("subscriptions", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").references(() => providers.id),
  name: text("name").notNull(),
  purpose: text("purpose").notNull(),
  category: text("category").notNull(),
  costClassification: text("cost_classification").notNull(),
  amountMicros: integer("amount_micros").notNull(),
  currency: text("currency").notNull(),
  billingFrequency: text("billing_frequency").notNull(),
  startDate: text("start_date").notNull(),
  renewalDate: text("renewal_date"),
  status: text("status").notNull(),
  environment: text("environment").notNull(),
  notes: text("notes"),
  ...timestamps,
});

export const budgets = sqliteTable("budgets", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  periodType: text("period_type").notNull(),
  amountMicros: integer("amount_micros").notNull(),
  currency: text("currency").notNull(),
  warningThresholdsJson: text("warning_thresholds_json").notNull(),
  activeFrom: text("active_from").notNull(),
  activeTo: text("active_to"),
});

export const issues = sqliteTable("issues", {
  id: text("id").primaryKey(),
  severity: text("severity").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  projectId: text("project_id").references(() => projects.id),
  providerId: text("provider_id").references(() => providers.id),
  usageEventId: text("usage_event_id").references(() => usageEvents.id),
  workflow: text("workflow"),
  suggestedAction: text("suggested_action").notNull(),
  technicalDetailsJson: text("technical_details_json").notNull().default("{}"),
  status: text("status").notNull().default("open"),
  detectedAt: text("detected_at").notNull(),
  resolvedAt: text("resolved_at"),
});
