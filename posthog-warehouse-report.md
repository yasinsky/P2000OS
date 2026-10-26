# PostHog Data Warehouse Setup

Created 2 of 7 detected sources in PostHog. Firecrawl, Langfuse, and OpenAI credential collection was declined; after two consecutive declines, Postmark and Supabase were handed off to browser setup as required by the workflow.

## Changes made

- Connected **Anthropic** with the `anthropic` prefix. Enabled tables: `api_keys`, `claude_code_analytics`, `claude_code_model_breakdown`, `cost_report`, `invites`, `usage_report`, `users`, `workspace_members`, and `workspaces`. The source is healthy; several incremental tables are still completing their initial sync.
- Connected **Cloudflare** with the `cloudflare` prefix. Enabled tables: `access_apps`, `access_groups`, `access_policies`, `access_users`, `accounts`, `api_gateway_operations`, `audit_logs`, `billable_usage`, `billing_usage`, `bot_management`, `custom_certificates`, `custom_hostnames`, `d1_databases`, `dns_analytics_report`, `dns_records`, `filters`, `firewall_rules`, `healthchecks`, `kv_namespaces`, `load_balancers`, `logpush_jobs`, `pagerules`, `page_shield_connections`, `page_shield_scripts`, `r2_buckets`, `rate_limits`, `rulesets`, `security_center_insights`, `snippets`, `spectrum_apps`, `ssl_certificate_packs`, `stream_usage`, `waiting_rooms`, `workers_routes`, `workers_scripts`, and `zones`. The initial sync completed successfully.
- No application source code or environment files were changed.

## Files created

- `posthog-warehouse-report.md`

## Manual steps

Finish the remaining source connections in PostHog:

- [Firecrawl browser setup](https://eu.i.posthog.com/project/291501/data-warehouse/new-source?kind=Firecrawl&utm_source=wizard&utm_campaign=warehouse-source) — API key prompt was declined.
- [Langfuse browser setup](https://eu.i.posthog.com/project/291501/data-warehouse/new-source?kind=Langfuse&utm_source=wizard&utm_campaign=warehouse-source) — supplied credentials failed validation, and correction was declined.
- [OpenAI browser setup](https://eu.i.posthog.com/project/291501/data-warehouse/new-source?kind=OpenAI&utm_source=wizard&utm_campaign=warehouse-source) — Admin API key prompt was declined.
- [Postmark browser setup](https://eu.i.posthog.com/project/291501/data-warehouse/new-source?kind=Postmark&utm_source=wizard&utm_campaign=warehouse-source) — credential collection stopped after consecutive declines.
- [Supabase browser setup](https://eu.i.posthog.com/project/291501/data-warehouse/new-source?kind=Supabase&utm_source=wizard&utm_campaign=warehouse-source) — credential collection stopped after consecutive declines. Use the Supabase Session pooler and database password in the browser form.

Review source and sync status on the [PostHog data sources page](https://eu.posthog.com/project/291501/data-management/sources).
