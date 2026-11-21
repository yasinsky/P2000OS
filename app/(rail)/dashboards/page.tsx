import type { Metadata } from "next";
import { BarList, ColumnChart, DataTable } from "../../../components/rail/charts";
import { Card, PageHeader, Pill, StatTile, TabLinks, Unavailable, ButtonLink, type PillTone } from "../../../components/rail/primitives";
import { getServerAiQuotaAdvisor } from "../../../lib/ai-routing/service";
import { getRoutingSummary } from "../../../lib/ai-routing/usage-summary";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { aggregateFeedback, renderFeedbackReportMarkdown } from "../../../lib/competitive-intelligence/feedback-aggregation";
import { currentWorkspace, runtimeEnv, workspaceDb } from "../../../lib/workspace/server";
import { getMemberUsage } from "../../../lib/member-usage";
import { CONSUMPTION_SORTS, getUserConsumption, type ConsumptionSort, type UserConsumptionRow } from "../../../lib/user-consumption";
import { getCostLabCostOverview, getSpendTotalRows } from "../../../lib/cost-lab-data";
import { spendTotals, type SpendTotal } from "../../../lib/cost-lab-metrics";
import { readCreditRows, type CreditRow } from "../../../lib/provider-credits";
import { resolveCostPeriodSelection } from "../../../lib/cost-periods";
import { DASHBOARD_VIEWS, formatMicros, formatMs, formatPercent, formatUsd, resolveView, type DashboardView } from "../../../lib/dashboard-format";
import { logFailure } from "../../../lib/monitoring";
import Link from "next/link";
import { operationHref } from "../../../lib/competitive-intelligence/operation-navigation";
import type { CiOperation, CiOperationalIssue } from "../../../lib/competitive-intelligence/types";

export const metadata: Metadata = { title: "Dashboards" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const viewLabels: Record<DashboardView, string> = { spend: "Spend & usage", routing: "Routing", operations: "Operations", policy: "Policy review", users: "Per user", mine: "My usage" };
const ranges = [{ id: "14d", label: "14 days" }, { id: "30d", label: "30 days" }, { id: "3m", label: "3 months" }] as const;

async function safe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    logFailure("page", `dashboards.${name}`, error);
    return null;
  }
}

function href(view: DashboardView, range: string, scope?: string) {
  const params = new URLSearchParams({ view, range });
  if (scope) params.set("scope", scope);
  return `/dashboards?${params.toString()}`;
}

export default async function DashboardsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const admin = currentWorkspace().role === "admin";
  // Members land on their own usage; the admin keeps spend first and sees "My usage" last.
  const views = DASHBOARD_VIEWS.filter((id) => id !== "mine" && (id !== "users" || admin));
  views.splice(admin ? views.length : 0, 0, "mine");
  const view = resolveView(views, params.view);
  const sort = CONSUMPTION_SORTS.find((item) => item === params.sort) ?? "spend";
  const selection = resolveCostPeriodSelection({ range: params.range });
  const range = selection.preset === "custom" ? "30d" : selection.preset;
  const scope = typeof params.scope === "string" ? params.scope : undefined;
  return (
    <>
      <PageHeader
        title="Dashboards"
        description={view === "mine"
          ? "Your own spend this calendar month (UTC) against your allowance, what it went on, and your latest AI tasks. Only your data is shown."
          : view === "operations"
          ? "Workspace operations across all dates: current work (up to 200), latest 50 history records by creation time, and latest 50 open issues. Company selection and spend date ranges do not filter this view."
          : view === "policy"
            ? "Read-only policy review from the latest 5,000 recorded decisions across all dates. Company selection and spend date ranges do not filter this view; proposals are not applied here."
            : `How PMM OS uses AI and what it costs, ${selection.current.label} (UTC). ${view === "routing" ? "Task and attempt metrics use this period; quota state uses its own rolling window. " : ""}Prompts and responses are not stored in usage telemetry.`}
        actions={view !== "operations" && view !== "policy" && view !== "mine" ? ranges.map((item) => (
          <ButtonLink key={item.id} href={href(view, item.id, scope)} variant={item.id === range ? "filled" : "outlined"}>{item.label}</ButtonLink>
        )) : undefined}
      />
      <TabLinks label="Dashboard views" tabs={views.map((id) => ({ href: href(id, range, scope), label: viewLabels[id], active: id === view }))} />
      <div className="mt-6 space-y-6">
        {view === "spend" ? <SpendView period={selection.current} /> : null}
        {view === "routing" ? <RoutingView period={selection.current} /> : null}
        {view === "mine" ? <MineView /> : null}
        {view === "users" ? <UsersView period={selection.current} range={range} sort={sort} /> : null}
        {view === "operations" ? <OperationsView /> : null}
        {view === "policy" ? <PolicyReviewView /> : null}
      </div>
    </>
  );
}

async function SpendView({ period }: { period: { start: Date; endExclusive: Date } }) {
  const [overview, totalRows, credits] = await Promise.all([
    safe("spend", () => getCostLabCostOverview({ ...period, startInput: "", endInput: "", label: "" })),
    safe("spend_totals", () => getSpendTotalRows(period)),
    safe("credits", () => readCreditRows(workspaceDb())),
  ]);
  if (!overview) return <Unavailable what="Spend data" />;
  const totals = totalRows ? spendTotals(totalRows) : null;
  const { summary } = overview;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Estimated spend" value={formatUsd(summary.estimated)} hint={`${summary.totalEvents} usage events`} />
        <StatTile label="Confirmed spend" value={formatUsd(summary.confirmed)} hint={`${summary.confirmedEvents} events confirmed by the provider`} />
        <StatTile label="Spend on successful events" value={formatUsd(summary.successfulSpend)} hint={`${summary.successfulResolvedEvents} priced events`} />
        <StatTile label="Unpriced events" value={String(summary.unresolvedEvents)} hint={summary.unresolvedEvents ? "No matching rate yet" : "Every event has a rate"} />
      </div>
      <Card title="Estimated spend per day (USD)">
        {summary.totalEvents ? <ColumnChart label="Estimated spend per day (USD, UTC)" points={overview.dailySpend} format={formatUsd} /> : <p className="text-sm text-ink-muted">No usage recorded in this period.</p>}
      </Card>
      <Card title="Search and capture credits" actions={<ButtonLink href="/settings" variant="text">Enter plans in Settings</ButtonLink>}>
        {credits ? <CreditTable rows={credits} /> : <Unavailable what="Credit data" />}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Spend by company">
          {totals ? <SpendTotalTable label="Company" rows={totals.byCompany} /> : <Unavailable what="Company totals" />}
        </Card>
        <Card title="Spend by task">
          {totals ? <SpendTotalTable label="Task" rows={totals.byTask} /> : <Unavailable what="Task totals" />}
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Spend by workflow · top 10 in period">
          {overview.workflowSpend.length ? <BarList rows={overview.workflowSpend} format={formatUsd} /> : <p className="text-sm text-ink-muted">No priced usage in this period.</p>}
        </Card>
        <Card title="Cost per successful usage event · top 10 workflows">
          <p className="mb-3 text-xs text-ink-muted">Estimated spend divided by successful priced usage events, not completed operations.</p>
          {overview.costPerSuccessfulOperation.length ? <BarList rows={overview.costPerSuccessfulOperation} format={formatUsd} /> : <p className="text-sm text-ink-muted">No successful priced usage events in this period.</p>}
        </Card>
      </div>
    </>
  );
}

function SpendTotalTable({ label, rows }: { label: string; rows: SpendTotal[] }) {
  return <DataTable columns={[label, "Cost", "Credits"]} empty="No usage recorded in this period." rows={rows.map((row) => [row.label, formatUsd(row.costUsd), row.credits.toLocaleString("en-GB")])} />;
}

const creditSource: Record<CreditRow["source"], string> = { live: "Live from provider", entered: "Recorded here, against your plan", none: "Recorded here, no plan entered" };

function CreditTable({ rows }: { rows: CreditRow[] }) {
  const amount = (value: number | null) => (value == null ? "–" : value.toLocaleString("en-GB"));
  return (
    <>
      <DataTable
        columns={["Provider", "Used", "Allowance", "Left", "Resets", "Source"]}
        empty=""
        rows={rows.map((row) => [row.live?.plan ? `${row.label} · ${row.live.plan}` : row.label, amount(row.used), amount(row.allowance), amount(row.remaining), row.live?.resetsOn ?? "–", creditSource[row.source]])}
      />
      <p className="mt-3 text-xs text-ink-muted">Browserless has no balance we can read reliably, so its units are estimated from capture time: one unit per 30 seconds. Its dashboard has the exact figure.</p>
    </>
  );
}

async function RoutingView({ period }: { period: { start: Date; endExclusive: Date } }) {
  const [summary, quotas] = await Promise.all([
    safe("routing", () => getRoutingSummary(period.start, period.endExclusive)),
    safe("quotas", () => getServerAiQuotaAdvisor().listScopes()),
  ]);
  if (!summary) return <Unavailable what="Routing data" />;
  const { totals } = summary;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="AI tasks" value={String(totals.runs)} />
        <StatTile label="Model attempts" value={String(totals.attempts)} hint={`${totals.runs ? (totals.attempts / totals.runs).toFixed(2) : "–"} per task`} />
        <StatTile label="Attempt success rate" value={formatPercent(totals.succeededAttempts, totals.attempts)} hint="Provider succeeded and output validated" />
        <StatTile label="Tasks that used a fallback" value={String(totals.fallbackRuns)} hint={formatPercent(totals.fallbackRuns, totals.runs) + " of tasks"} />
      </div>
      <Card title="Models">
        <DataTable
          columns={["Model", "Attempts", "Success", "Avg latency", "Cost"]}
          empty="No routed AI attempts in this period."
          rows={summary.models.map((row) => [`${row.providerId} / ${row.modelId}`, row.attempts, formatPercent(row.succeeded, row.attempts), formatMs(row.avgLatencyMs), formatMicros(row.costMicros)])}
        />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Tasks">
          <DataTable
            columns={["Module / task", "Runs", "Completed", "Fallback"]}
            empty="No AI tasks in this period."
            rows={summary.tasks.map((row) => [`${row.moduleId} / ${row.taskKind}`, row.runs, formatPercent(row.completed, row.runs), row.withFallback])}
          />
        </Card>
        <Card title="Failure reasons">
          {summary.failures.length ? <BarList rows={summary.failures.map((row) => ({ label: row.category.replaceAll("_", " "), value: row.count }))} format={(value) => String(value)} /> : <p className="text-sm text-ink-muted">No failed attempts in this period.</p>}
        </Card>
      </div>
      <Card title="AI task quotas" actions={<ButtonLink href="/settings" variant="text">Edit in Settings</ButtonLink>}>
        <p className="mb-3 text-xs text-ink-muted">Current quota state uses each scope&apos;s rolling window, not the selected reporting period.</p>
        {quotas === null ? <Unavailable what="Quota data" /> : (
          <DataTable
            columns={["Scope", "State", "Quota"]}
            empty="No quota scopes yet."
            rows={quotas.map((scope) => [scope.scopeId, scope.calibrationState, scope.quotaUsd != null ? `${formatUsd(scope.quotaUsd)} / ${scope.windowHours}h` : "Calibrating"])}
          />
        )}
      </Card>
    </>
  );
}

async function MineView() {
  const usage = await safe("mine", () => getMemberUsage(workspaceDb()));
  if (!usage) return <Unavailable what="Your usage" />;
  const { cap } = usage;
  const percent = cap.capUsd ? Math.min(100, Math.round((cap.spentUsd / cap.capUsd) * 100)) : null;
  const label = (value: string) => value.replaceAll("-", " ").replaceAll("_", " ");
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label={`Spent this month (${usage.month})`} value={formatUsd(cap.spentUsd)} hint={cap.capUsd != null ? `of ${formatUsd(cap.capUsd)} ${cap.fixedByAdmin ? "allowance set by the admin" : "monthly cap"}` : "No monthly cap set"} />
        <StatTile label="Left this month" value={cap.capUsd != null ? formatUsd(Math.max(0, cap.capUsd - cap.spentUsd)) : "–"} hint={cap.exceeded ? "Allowance reached: AI tasks that use the shared keys are paused" : percent != null ? `${percent}% used` : undefined} />
        <StatTile label="Spent on your own keys" value={formatUsd(usage.ownKeySpendUsd)} hint="Does not count toward the allowance" />
      </div>
      {percent != null ? (
        <div role="img" aria-label={`${percent}% of this month's allowance used`} className="h-2 rounded-full bg-subtle">
          <div className={`h-2 rounded-full ${cap.exceeded ? "bg-danger" : "bg-brand"}`} style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      <Card title="What you used it on this month">
        <DataTable
          columns={["Module / task", "Calls", "Failed", "Spend"]}
          empty="No usage recorded this month."
          rows={usage.byTask.map((row) => [`${label(row.module)} / ${label(row.task)}`, row.calls.toLocaleString("en-GB"), row.failed.toLocaleString("en-GB"), formatUsd(row.costUsd)])}
        />
      </Card>
      <Card title="Recent AI tasks">
        <DataTable
          columns={["When (UTC)", "Task", "What happened", "Model", "Cost"]}
          empty="No AI tasks yet."
          rows={usage.recent.map((run) => [
            <time key={run.taskId} dateTime={run.at}>{run.at.slice(0, 16).replace("T", " ")}</time>,
            `${label(run.module)} / ${label(run.taskKind)}`,
            <Pill key="o" tone={run.tone}>{run.outcome}</Pill>,
            run.model ?? "–",
            formatUsd(run.costUsd),
          ])}
        />
      </Card>
    </>
  );
}

const sortLabels: Record<ConsumptionSort, string> = { spend: "Spend", calls: "Calls", failures: "Failed calls", name: "Name" };

async function UsersView({ period, range, sort }: { period: { start: Date; endExclusive: Date }; range: string; sort: ConsumptionSort }) {
  const rows = await safe("users", () => getUserConsumption(currentWorkspace(), runtimeEnv(), period, sort));
  if (!rows) return <Unavailable what="Per-user consumption" />;
  const failureRate = (row: UserConsumptionRow) => formatPercent(row.failedCalls, row.calls);
  const fallbackRate = (row: UserConsumptionRow) => formatPercent(row.tasksWithFallback, row.aiTasks);
  return (
    <Card title="Consumption per person" actions={<ButtonLink href={`/api/v1/admin/consumption?range=${range}&sort=${sort}`} variant="text">Download CSV</ButtonLink>}>
      <p className="mb-3 text-xs text-ink-muted">
        Each person works in their own database, so every figure is that person&apos;s own. Pooled spend uses your shared keys and counts toward their monthly allowance; own-key spend is paid from their own keys and does not. Sorted by {sortLabels[sort].toLowerCase()}.
      </p>
      <nav aria-label="Sort people by" className="mb-4 flex flex-wrap gap-2">
        {CONSUMPTION_SORTS.map((item) => (
          <ButtonLink key={item} href={href("users", range) + `&sort=${item}`} variant={item === sort ? "filled" : "outlined"}>{sortLabels[item]}</ButtonLink>
        ))}
      </nav>
      <DataTable
        columns={["Person", "Pooled spend", "Allowance / month", "Own-key spend", "Calls", "Failed", "Tokens", "AI tasks", "Used a fallback"]}
        empty="No people are registered yet."
        rows={rows.map((row) => [
          <div key={row.email}><p>{row.displayName ?? row.email}{row.disabled ? " · disabled" : ""}</p><p className="text-xs text-ink-muted">{row.displayName ? `${row.email} · ` : ""}{row.role}{row.error ? ` · could not read: ${row.error}` : ""}</p></div>,
          formatUsd(row.pooledSpendUsd),
          row.allowanceUsd == null ? "–" : formatUsd(row.allowanceUsd),
          formatUsd(row.ownKeySpendUsd),
          row.calls.toLocaleString("en-GB"),
          `${row.failedCalls.toLocaleString("en-GB")} (${failureRate(row)})`,
          row.tokens.toLocaleString("en-GB"),
          row.aiTasks.toLocaleString("en-GB"),
          `${row.tasksWithFallback.toLocaleString("en-GB")} (${fallbackRate(row)})`,
        ])}
      />
    </Card>
  );
}

const stateTone: Record<string, PillTone> = {
  succeeded: "success", running: "info", queued: "neutral", awaiting_review: "warning",
  partially_succeeded: "warning", blocked: "danger", unresolved: "danger", failed: "danger", stale: "danger",
};

async function OperationsView() {
  const repository = getCiRepository();
  const [operations, active, issues] = await Promise.all([
    safe("operations", () => repository.listOperations({ history: true, limit: 50 })),
    safe("active_operations", () => repository.listOperations({ active: true, limit: 200 })),
    safe("issues", () => repository.listOperationalIssues({ limit: 50 })),
  ]);
  const history = operations ?? [];
  const counts = new Map<string, number>();
  for (const operation of history) counts.set(operation.state, (counts.get(operation.state) ?? 0) + 1);
  return (
    <>
      <div id="active-operations" className="scroll-mt-24">
        <Card title="Current work" actions={<ButtonLink href="/competitive-intelligence/issues?category=review" variant="text">Review queue</ButtonLink>}>
          <p className="mb-3 text-xs text-ink-muted">Up to 200 active-company or workspace operations, ordered running, queued, then awaiting review; newest first within each state. Counts are operations, not individual proposals. Empty extraction results are valid outcomes.</p>
          {active === null ? <Unavailable what="Current operations" /> : <OperationTable operations={active} issues={issues ?? []} />}
        </Card>
      </div>
      <Card title="Operation history">
        <p className="mb-3 text-xs text-ink-muted">Latest 50 non-current (including blocked/unresolved) or archived-company records by creation time, across all dates. State counts describe only the loaded history, not lifetime totals. Archived records are read-only.</p>
        {operations === null ? <Unavailable what="Operations" /> : operations.length === 0 ? <p className="text-sm text-ink-muted">No operations recorded yet.</p> : (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              {[...counts].map(([state, count]) => <Pill key={state} tone={stateTone[state] ?? "neutral"}>{count} {state.replaceAll("_", " ")}</Pill>)}
            </div>
            <OperationTable operations={history} issues={issues ?? []} />
          </>
        )}
      </Card>
      <Card title="Open issues" actions={<ButtonLink href="/competitive-intelligence/issues" variant="text">Open Issue Center</ButtonLink>}>
        <p className="mb-3 text-xs text-ink-muted">Latest 50 open issue records for active companies, ordered by last seen across all dates. Seen counts are recorded occurrences per issue, not totals for the spend period.</p>
        {issues === null ? <Unavailable what="Issues" /> : (
          <DataTable
            columns={["Issue", "Company", "Stage", "Seen", "Next action"]}
            empty="No open issues."
            rows={issues.map((issue) => [issue.issueType.replaceAll("_", " "), issue.companyName ?? "–", issue.stage.replaceAll("_", " "), issue.occurrenceCount, <Link prefetch={false} key={issue.id} href={issue.primaryActionRoute ?? `/competitive-intelligence/issues?code=${encodeURIComponent(issue.safeErrorCode ?? "")}`} className="text-brand-ink underline">Resolve / inspect</Link>])}
          />
        )}
      </Card>
    </>
  );
}

function OperationTable({ operations, issues }: { operations: CiOperation[]; issues: CiOperationalIssue[] }) {
  return <DataTable columns={["Operation / outcome", "Company", "State", "Requested (UTC)", "Next action"]} empty="No operations in this group." rows={operations.map((operation) => [
    <div key={operation.id}><p>{operation.operationType.replaceAll("_", " ")}</p><p className="text-xs text-ink-muted">{operation.message}</p><details className="text-xs"><summary>Technical details</summary>{operation.id}{operation.safeErrorCode ? ` · ${operation.safeErrorCode}` : ""}</details></div>,
    operation.companyId ? <Link prefetch={false} key="company" className="text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(operation.companyId)}`}>{operation.companyName ?? "Company"}{operation.companyStatus === "archived" ? " · Archived / read-only" : ""}</Link> : "Workspace",
    operation.state.replaceAll("_", " "),
    <div key="time"><time dateTime={operation.createdAt}>{operation.createdAt.replace("T", " ").replace(/Z$/, " UTC")}</time>{operation.startedAt ? <p className="text-xs text-ink-muted">Started: <time dateTime={operation.startedAt}>{operation.startedAt.replace("T", " ").replace(/Z$/, " UTC")}</time></p> : <p className="text-xs text-ink-muted">Not started</p>}</div>,
    <Link prefetch={false} key="action" className="text-brand-ink underline" href={operationHref({ ...operation, resultRoute: operation.companyStatus === "archived" ? operation.resultRoute : issues.find((issue) => issue.lastOperationId === operation.id)?.primaryActionRoute ?? operation.resultRoute })}>{operation.companyStatus === "archived" ? "Inspect history" : operation.state === "awaiting_review" ? "Review" : ["failed", "blocked", "unresolved", "stale", "partially_succeeded"].includes(operation.state) ? "Resolve / inspect" : "Open result / progress"}</Link>,
  ])} />;
}

/** Policy review: the feedback aggregation, read-only. Proposals are text; nothing here applies them. */
async function PolicyReviewView() {
  const records = await safe("policy_feedback", () => getCiRepository().signals.listFeedbackEvents({ limit: 5_000 }));
  if (!records) return <Unavailable what="Feedback decisions" />;
  const report = aggregateFeedback(records);
  const markdown = `${renderFeedbackReportMarkdown(report)}\n\nCoverage: latest 5,000 recorded decisions maximum, across all dates. This is a bounded sample, not a complete lifetime report. Company selection and spend date ranges do not filter it.\n`;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Decisions in loaded sample" value={String(report.totalDecisions)} hint={report.firstDecisionAt ? `Latest 5,000 maximum; ${report.firstDecisionAt.slice(0, 10)} to ${report.lastDecisionAt?.slice(0, 10)} (UTC)` : "No recorded decisions"} />
        <StatTile label="Proposed changes" value={String(report.proposals.length)} hint="Read-only; nothing is applied from here" />
        <StatTile label="Latest decision" value={report.lastDecisionAt ? report.lastDecisionAt.slice(0, 10) : "–"} hint={`Under ranking policy ${(report.policyVersions.ranking ?? ["unknown"]).join(", ")}`} />
      </div>
      <Card title="Proposed policy changes">
        {report.proposals.length ? (
          <ol className="space-y-4">
            {report.proposals.map((proposal) => (
              <li key={proposal.id} className="text-sm">
                <p className="font-medium text-ink">{proposal.title}</p>
                <p className="text-ink-muted">Target: {proposal.target}</p>
                <p className="mt-1 text-ink-muted">{proposal.rationale} Evidence: {proposal.evidence.matching} of {proposal.evidence.total}.</p>
                <p className="mt-1 text-ink-muted">Proposed change: {proposal.proposedChange}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-muted">
            {report.totalDecisions
              ? "No pattern has enough decisions to propose a change yet."
              : "No decisions recorded yet. Accepting, rejecting or correcting signals and stages feeds this view."}
          </p>
        )}
        <p className="mt-4 text-xs text-ink-muted">Applying a proposal is a code change with a new policy version. <code>npm run db:ci:feedback-report</code> produces a separate report from the local database by default, using up to 20,000 decisions; it can differ from this sample.</p>
      </Card>
      <Card title="Report as Markdown">
        <details>
          <summary className="cursor-pointer text-sm text-brand-ink">Show the full report</summary>
          <pre className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap text-xs text-ink-muted">{markdown}</pre>
        </details>
      </Card>
    </>
  );
}
