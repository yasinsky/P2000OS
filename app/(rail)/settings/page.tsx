import type { Metadata } from "next";
import { SettingsForm } from "../../../components/settings-form";
import { DataTable } from "../../../components/rail/charts";
import { EmailIntakeSettings } from "../../../components/rail/email-intake-settings";
import { loadIntakeSettings } from "../../../lib/email-intake/settings";
import { ButtonLink, Card, PageHeader, Pill, TabLinks } from "../../../components/rail/primitives";
import { getSupabaseSession } from "../../../lib/supabase/server";
import { getCostLabDetail } from "../../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../../lib/cost-periods";
import { SETTINGS_TABS, formatUsd, formatMs, resolveView, type SettingsTab } from "../../../lib/dashboard-format";
import { defaultModulePolicies } from "../../../lib/ai-routing/module-policy-registry";
import { routingPolicyV1 } from "../../../lib/ai-routing/routing-policy";
import { getAiRouterHealth, getServerAiQuotaAdvisor } from "../../../lib/ai-routing/service";
import { isAdmin, currentWorkspace, runtimeEnv, workspaceDb } from "../../../lib/workspace/server";
import { EconomyOrderControl } from "../../../components/rail/economy-order-control";
import { readEconomyOrder } from "../../../lib/ai-routing/economy-order";
import { ProviderKeysPanel } from "../../../components/rail/provider-keys-panel";
import { clientCategories } from "../../../lib/credentials/catalog";
import { listCredentials } from "../../../lib/credentials/store";
import { pooledProviders } from "../../../lib/credentials/runtime";
import { UsersPanel } from "../../../components/rail/users-panel";
import { listUsers } from "../../../lib/users/store";
import { SlackSettings } from "../../../components/rail/slack-settings";
import { loadSlackSettings } from "../../../lib/slack/settings";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<SettingsTab, string> = { budgets: "Budgets & quotas", models: "Models & routing", keys: "Provider keys", intake: "Email capture", slack: "Slack", users: "Users" };

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const admin = isAdmin();
  const visibleTabs = SETTINGS_TABS.filter((id) => (id !== "users" && id !== "intake") || admin);
  const tab = resolveView(visibleTabs, params.tab);
  const scope = typeof params.scope === "string" ? `&scope=${encodeURIComponent(params.scope)}` : "";
  // Data is loaded here, not in async child components, so every panel is a
  // plain synchronous render (the page can be rendered to static markup).
  const budgets = tab === "budgets" ? await loadBudgets(params) : null;
  const health = tab === "models" ? await getAiRouterHealth() : null;
  const economyOrder = tab === "models" ? await readEconomyOrder(workspaceDb()).catch(() => null) : null;
  const credentials = tab === "keys" ? await listCredentials(workspaceDb()) : null;
  const users = tab === "users" ? await listUsers(currentWorkspace().db, runtimeEnv()).catch(() => []) : null;
  const intake = tab === "intake" ? await loadIntakeSettings(await getSupabaseSession()) : null;
  const slack = tab === "slack" ? await loadSlackSettings(typeof params.link === "string" ? params.link : undefined) : null;
  const verification = typeof params.verification === "string" ? params.verification : undefined;
  return (
    <>
      <PageHeader
        title="Settings"
        description="Budgets, AI task quotas, model routing and capture configuration. Day-to-day AI usage lives in Dashboards."
        actions={<ButtonLink href="/dashboards">Open Dashboards</ButtonLink>}
      />
      <TabLinks label="Settings sections" tabs={visibleTabs.map((id) => ({ href: `/settings?tab=${id}${scope}`, label: tabLabels[id], active: id === tab }))} />
      <div className="mt-6 space-y-6">
        {budgets ? <SettingsForm budget={budgets.budget} exchangeRate={budgets.exchangeRate} quotas={budgets.quotas} /> : null}
        {health ? <ModelsTab health={health} economyOrder={economyOrder} /> : null}
        {credentials ? (
          <Card title="Provider keys">
            <ProviderKeysPanel categories={clientCategories()} initial={credentials} shared={pooledProviders()} storageReady={typeof runtimeEnv().CREDENTIALS_MASTER_KEY === "string" && String(runtimeEnv().CREDENTIALS_MASTER_KEY).trim().length >= 32} />
          </Card>
        ) : null}
        {users ? (
          <Card title="Users">
            <UsersPanel initial={users} />
          </Card>
        ) : null}
        {intake ? <EmailIntakeSettings {...intake} verification={verification} /> : null}
        {slack ? <SlackSettings view={slack} flash={typeof params.slack === "string" ? params.slack : undefined} /> : null}
      </div>
      <div className="mt-10 border-t border-line pt-6">
        {/* Cloudflare Access owns the session; this endpoint ends it. A plain
            anchor so the browser does a full navigation to the edge path. */}
        <a href="/cdn-cgi/access/logout" className="inline-flex items-center rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-subtle">
          Log out
        </a>
      </div>
    </>
  );
}

async function loadBudgets(params: Record<string, string | string[] | undefined>) {
  const selection = resolveCostPeriodSelection(params);
  const asOf = new Date(selection.current.endExclusive.getTime() - 1);
  const [{ budget, exchangeRate }, quotas] = await Promise.all([
    getCostLabDetail({ budget: true, exchangeRate: true }, asOf),
    (async () => {
      try {
        return await getServerAiQuotaAdvisor().listScopes();
      } catch (error) {
        console.warn({
          component: "ai_quota_advisor",
          event: "page_widget_unavailable",
          page: "app/(rail)/settings/page.tsx",
          message: error instanceof Error ? error.message : "Unknown quota advisor error",
        });
        return null;
      }
    })(),
  ]);
  return { budget, exchangeRate, quotas };
}

function ModelsTab({ health, economyOrder }: { health: Awaited<ReturnType<typeof getAiRouterHealth>>; economyOrder: string[] | null }) {
  const tone = health.status === "operational" ? "success" : "warning";
  const providers = Object.entries(health.providers ?? {}) as [string, { status?: string }][];
  return (
    <>
      <Card title="Router status">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Pill tone={tone}>{health.status}</Pill>
          <span className="text-ink-muted">Policy {health.policy_version} · {health.configured_models} models configured</span>
        </div>
        {health.note ? <p role="status" className="mt-3 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">{health.note}</p> : null}
        <div className="mt-4">
          <DataTable
            columns={["Provider", "Status"]}
            empty="No provider adapters are registered. Add provider keys to enable routing."
            rows={providers.map(([id, check]) => [id, check.status ?? "unknown"])}
          />
        </div>
        {providers.some(([, check]) => check.status === "unavailable") ? (
          <p role="status" className="mt-3 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
            {providers.filter(([, check]) => check.status === "unavailable").map(([id]) => id).join(", ")} did not answer the status check, usually because its key is missing, expired or has no access.{" "}
            <a href="/settings?tab=keys" className="font-medium underline">Check provider keys</a>. Tasks can still run on the other providers.
          </p>
        ) : null}
        {providers.some(([, check]) => (check.status ?? "unknown") === "unknown") ? <p className="mt-2 text-xs text-ink-muted">“Unknown” means the provider has no status check, not that it is failing.</p> : null}
        <p className="mt-3 text-xs text-ink-muted">Routing is deterministic: hard rules first, then weighted scoring. No model chooses a model. Changing the policy is a code change, so the values below are read-only; only the order of use for economy tasks can be changed here.</p>
      </Card>
      <Card title="Order of use for economy tasks">
        {economyOrder ? <EconomyOrderControl initialOrder={economyOrder} geminiReady={Object.hasOwn(health.providers ?? {}, "google")} /> : <p className="text-sm text-ink-muted">The order could not be loaded. The default still applies.</p>}
      </Card>
      <Card title="Quality tiers">
        <DataTable
          columns={["Tier", "Max cost", "Max latency", "Max attempts"]}
          empty=""
          rows={Object.entries(routingPolicyV1.qualityTiers).map(([tier, config]) => [tier, formatUsd(config.maxCostUsd), formatMs(config.maxLatencyMs), config.retryPolicy.maxTotalAttempts])}
        />
        <p className="mt-3 text-xs text-ink-muted">Hard caps for every task: {routingPolicyV1.hardMaxTotalAttempts} attempts and {formatUsd(routingPolicyV1.absoluteMaxCostUsd)}.</p>
      </Card>
      <Card title="Module policies">
        <DataTable
          columns={["Module", "Default tier", "Default max cost", "Rules"]}
          empty=""
          rows={defaultModulePolicies.map((policy) => [policy.moduleId, policy.defaultQualityTier ?? "–", formatUsd(policy.defaultMaxCostUsd), (policy.policyTags ?? []).join(", ") || "–"])}
        />
        <p className="mt-3 text-xs text-ink-muted">Confidential email content needs explicit per-provider approval before it is sent to a model.</p>
      </Card>
    </>
  );
}
