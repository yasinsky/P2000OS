import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
const config = resolve(root, "wrangler.local.jsonc");
const database = "site-creator-d1";
const files = [
  resolve(root, "drizzle/0000_glossy_juggernaut.sql"),
  resolve(root, "drizzle/0002_ai_reasoning_router.sql"),
  resolve(root, "drizzle/0004_competitive_intelligence.sql"),
  resolve(root, "drizzle/0005_company_profile_enrichment.sql"),
  resolve(root, "drizzle/0006_competitive_intelligence_reliability.sql"),
  resolve(root, "drizzle/0007_cost_lab_internal_telemetry.sql"),
  resolve(root, "drizzle/0008_scrapingbee_primary_collection.sql"),
  resolve(root, "db/seed.sql"),
  resolve(root, "drizzle/0009_scrapingbee_trial_rate.sql"),
  resolve(root, "drizzle/0010_company_knowledge_layer.sql"),
  resolve(root, "drizzle/0011_email_intake_foundation.sql"),
  resolve(root, "drizzle/0012_compete_review_flexibility.sql"),
  resolve(root, "drizzle/0013_offboard_scrapingbee.sql"),
  resolve(root, "drizzle/0014_organisation_categories_and_recognition.sql"),
  resolve(root, "drizzle/0015_ai_quota_scopes.sql"),
  resolve(root, "drizzle/0016_industry_governance_analysis.sql"),
  resolve(root, "drizzle/0017_link_resolution_cost_mapping.sql"),
  resolve(root, "drizzle/0018_personas.sql"),
  resolve(root, "drizzle/0019_persona_baseline.sql"),
  resolve(root, "drizzle/0020_self_company.sql"),
  resolve(root, "drizzle/0021_regulator_review_state.sql"),
  resolve(root, "drizzle/0022_evidence_labels.sql"),
  resolve(root, "drizzle/0023_evidence_archive.sql"),
  resolve(root, "drizzle/0024_statement_sentiment.sql"),
  resolve(root, "drizzle/0025_archive_state.sql"),
  resolve(root, "drizzle/0026_context_manual.sql"),
  resolve(root, "drizzle/0027_regulator_settings.sql"),
  resolve(root, "drizzle/0028_company_data_sources.sql"),
  resolve(root, "drizzle/0029_dossier_foundation.sql"),
  resolve(root, "drizzle/0030_events.sql"),
  resolve(root, "drizzle/0031_signals.sql"),
  resolve(root, "drizzle/0032_dossiers.sql"),
  resolve(root, "drizzle/0033_onboarding.sql"),
  resolve(root, "drizzle/0034_positioning.sql"),
  resolve(root, "drizzle/0035_brief_readiness.sql"),
  resolve(root, "drizzle/0036_positioning_revision.sql"),
  resolve(root, "drizzle/0037_documentation_discovery.sql"),
  resolve(root, "drizzle/0038_host_capture_override.sql"),
  resolve(root, "drizzle/0039_knowledge_relevance.sql"),
  resolve(root, "drizzle/0040_spend_visibility.sql"),
  resolve(root, "drizzle/0041_app_users.sql"),
  resolve(root, "drizzle/0042_workspace_credentials.sql"),
  resolve(root, "drizzle/0043_pooled_spend.sql"),
  resolve(root, "drizzle/0044_persona_wizard.sql"),
  resolve(root, "drizzle/0045_slack_connector.sql"),
  resolve(root, "drizzle/0046_onboarding_discovery.sql"),
  resolve(root, "drizzle/0047_page_structure_shadow.sql"),
  resolve(root, "drizzle/0048_page_templates.sql"),
  resolve(root, "drizzle/0049_page_cards.sql"),
  resolve(root, "drizzle/0050_extraction_ledger.sql"),
  resolve(root, "drizzle/0051_event_claims.sql"),
  resolve(root, "drizzle/0052_company_product_overrides.sql"),
  resolve(root, "drizzle/0053_knowledge_item_removal.sql"),
  resolve(root, "drizzle/0054_evidence_changes.sql"),
  resolve(root, "drizzle/0055_entity_links.sql"),
  resolve(root, "drizzle/0056_regulation_links.sql"),
  resolve(root, "drizzle/0057_regulation_proposals.sql"),
  resolve(root, "drizzle/0058_formats.sql"),
  resolve(root, "drizzle/0059_certifications_research.sql"),
  resolve(root, "drizzle/0060_geo_language_layer.sql"),
  resolve(root, "drizzle/0061_evidence_dates.sql"),
  resolve(root, "drizzle/0063_host_route_ledger.sql"),
  resolve(root, "drizzle/0064_event_dates_and_links.sql"),
  resolve(root, "drizzle/0065_named_things.sql"),
  resolve(root, "drizzle/0066_signal_coverage.sql"),
  resolve(root, "drizzle/0067_discovery_workstreams.sql"),
  resolve(root, "drizzle/0068_company_identity.sql"),
  resolve(root, "drizzle/0069_company_lookalikes.sql"),
  resolve(root, "drizzle/0070_company_support_offerings.sql"),
  resolve(root, "drizzle/0071_company_name_shared.sql"),
  resolve(root, "drizzle/0072_mention_dismissals.sql"),
  resolve(root, "drizzle/0073_change_seen.sql"),
];

// Column-adding migrations cannot be re-run; skip each once its column exists.
// Table-creating migrations use IF NOT EXISTS, and probing one of their columns
// skips the file entirely on later runs.
const columnProbes = {
  "0028_company_data_sources.sql": ["ci_companies", "data_sources_json"],
  "0029_dossier_foundation.sql": ["ci_taxonomy_terms", "dimension"],
  "0030_events.sql": ["ci_events", "date_precision"],
  "0031_signals.sql": ["ci_evidence_stage", "prior_version"],
  "0032_dossiers.sql": ["ci_dossiers", "inputs_json"],
  "0034_positioning.sql": ["ci_positioning_axes", "x_axis_slug"],
  "0035_brief_readiness.sql": ["ci_briefs", "readiness_json"],
  "0036_positioning_revision.sql": ["ci_positioning_axes", "revision"],
  "0037_documentation_discovery.sql": ["ci_sources", "last_snapshot_id"],
  "0038_host_capture_override.sql": ["ci_host_access", "override_until"],
  "0039_knowledge_relevance.sql": ["ci_company_knowledge_items", "relevance"],
  "0043_pooled_spend.sql": ["usage_events", "key_source"],
  "0046_onboarding_discovery.sql": ["ci_competitor_candidates", "relevance_score"],
  "0048_page_templates.sql": ["ci_page_structures", "page_type"],
  "0051_event_claims.sql": ["ci_events", "related_event_id"],
  "0053_knowledge_item_removal.sql": ["ci_company_knowledge_items", "removed_at"],
  // 0056, 0058 and 0059 rebuild the link table (dropping rows), so each is gated on a marker of its own or a later migration.
  "0056_regulation_links.sql": ["ci_regulation_proposals", "slug"],
  "0058_formats.sql": ["ci_regulations", "kind"],
  "0059_certifications_research.sql": ["ci_regulation_research", "slug"],
  "0067_discovery_workstreams.sql": ["ci_discovery_workstreams", "lane"],
  "0068_company_identity.sql": ["ci_companies", "aliases_json"],
  "0069_company_lookalikes.sql": ["ci_company_lookalikes", "host"],
  "0070_company_support_offerings.sql": ["ci_company_support_offerings", "url_key"],
  "0071_company_name_shared.sql": ["ci_companies", "name_shared"],
  "0072_mention_dismissals.sql": ["ci_company_mention_dismissals", "evidence_id"],
  "0073_change_seen.sql": ["ci_change_seen", "seen_through"],
};

for (const file of files) {
  const columnProbe = Object.entries(columnProbes).find(([name]) => file.endsWith(name));
  if (columnProbe) {
    const [, [table, column]] = columnProbe;
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        `SELECT COUNT(*) AS ready FROM pragma_table_info('${table}') WHERE name = '${column}'`,
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0006_competitive_intelligence_reliability.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ai_task_attempts') WHERE name = 'provider_error_code'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0007_cost_lab_internal_telemetry.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('usage_events') WHERE name = 'provider_reported_cost_usd_micros'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0008_scrapingbee_primary_collection.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('usage_events') WHERE name = 'credit_count'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0010_company_knowledge_layer.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_company_profile_scan_runs') WHERE name = 'research_topics_json'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0012_compete_review_flexibility.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_companies') WHERE name = 'validated_fields_json'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0014_organisation_categories_and_recognition.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_companies') WHERE name = 'category'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0015_ai_quota_scopes.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ai_task_runs') WHERE name = 'framework_id'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0016_industry_governance_analysis.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_insights') WHERE name = 'compliance_type'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0020_self_company.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_companies') WHERE name = 'is_self'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0021_regulator_review_state.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_evidence_workflow_state') WHERE name = 'review_status'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  if (file.endsWith("0025_archive_state.sql")) {
    const probe = spawnSync(
      process.execPath,
      [
        wrangler,
        "d1",
        "execute",
        database,
        "--local",
        "--config",
        config,
        "--persist-to",
        resolve(root, ".wrangler/state"),
        "--command",
        "SELECT COUNT(*) AS ready FROM pragma_table_info('ci_insights') WHERE name = 'archived_at'",
        "--json",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
          WRANGLER_WRITE_LOGS: "false",
        },
      },
    );
    if (probe.status === 0 && /"ready"\s*:\s*1/.test(probe.stdout)) continue;
  }
  const result = spawnSync(
    process.execPath,
    [
      wrangler,
      "d1",
      "execute",
      database,
      "--local",
      "--config",
      config,
      "--persist-to",
      resolve(root, ".wrangler/state"),
      "--file",
      file,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        WRANGLER_LOG_PATH: resolve(root, ".wrangler/logs"),
        WRANGLER_WRITE_LOGS: "false",
      },
    },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    process.stdout.write(result.stdout);
    process.exit(result.status ?? 1);
  }
}

console.log("Local D1 schema and Cost Lab reference data are ready.");
