import type { Metadata } from "next";
import { BarList, ColumnChart, DataTable } from "../../../components/rail/charts";
import { Card, PageHeader, Pill, StatTile, TabLinks, Unavailable, ButtonLink, type PillTone } from "../../../components/rail/primitives";
import { getServerAiQuotaAdvisor } from "../../../lib/ai-routing/service";
import { getRoutingSummary } from "../../../lib/ai-routing/usage-summary";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { aggregateFeedback, renderFeedbackReportMarkdown } from "../../../lib/competitive-intelligence/feedback-aggregation";
import { getCostLabCostOverview } from "../../../lib/cost-lab-data";
import { resolveCostPeriodSelection } from "../../../lib/cost-periods";
import { DASHBOARD_VIEWS, formatMicros, formatMs, formatPercent, formatUsd, resolveView, type DashboardView } from "../../../lib/dashboard-format";
import { logFailure } from "../../../lib/monitoring";
import Link from "next/link";
import { operationHref } from "../../../lib/competitive-intelligence/operation-navigation";
import type { CiOperation, CiOperationalIssue } from "../../../lib/competitive-intelligence/types";

export const metadata: Metadata = { title: "Dashboards" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const viewLabels: Record<DashboardView, string> = { spend: "Spend & usage", routing: "Routing", operations: "Operations", policy: "Policy review" };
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
  const view = resolveView(DASHBOARD_VIEWS, params.view);
  const selection = resolveCostPeriodSelection({ range: params.range });
  const range = selection.preset === "custom" ? "30d" : selection.preset;
  const scope = typeof params.scope === "string" ? params.scope : undefined;
  return (
    <>
      <PageHeader
        title="Dashboards"
        description={`How PMM OS uses AI and what it costs, ${selection.current.label}. Prompts and responses are not stored, so none appear here.`}
        actions={view !== "operations" && view !== "policy" ? ranges.map((item) => (
          <ButtonLink key={item.id} href={href(view, item.id, scope)} variant={item.id === range ? "filled" : "outlined"}>{item.label}</ButtonLink>
        )) : undefined}
      />
      <TabLinks label="Dashboard views" tabs={DASHBOARD_VIEWS.map((id) => ({ href: href(id, range, scope), label: viewLabels[id], active: id === view }))} />
      <div className="mt-6 space-y-6">
        {view === "spend" ? <SpendView period={selection.current} /> : null}
        {view === "routing" ? <RoutingView period={selection.current} /> : null}
        {view === "operations" ? <OperationsView /> : null}
        {view === "policy" ? <PolicyReviewView /> : null}
      </div>
    </>
  );
}

async function SpendView({ period }: { period: { start: Date; endExclusive: Date } }) {
  const overview = await safe("spend", () => getCostLabCostOverview({ ...period, startInput: "", endInput: "", label: "" }));
  if (!overview) return <Unavailable what="Spend data" />;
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
        {summary.totalEvents ? <ColumnChart label="Estimated spend per day" points={overview.dailySpend} format={formatUsd} /> : <p className="text-sm text-ink-muted">No usage recorded in this period.</p>}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Spend by workflow">
          {overview.workflowSpend.length ? <BarList rows={overview.workflowSpend} format={formatUsd} /> : <p className="text-sm text-ink-muted">No priced usage in this period.</p>}
        </Card>
        <Card title="Cost per successful operation">
          {overview.costPerSuccessfulOperation.length ? <BarList rows={overview.costPerSuccessfulOperation} format={formatUsd} /> : <p className="text-sm text-ink-muted">No successful priced operations in this period.</p>}
        </Card>
      </div>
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

const stateTone: Record<string, PillTone> = {
  succeeded: "success", running: "info", queued: "neutral", awaiting_review: "warning",
  partially_succeeded: "warning", blocked: "danger", unresolved: "danger", failed: "danger", stale: "danger",
};

async function OperationsView() {
  const repository = getCiRepository();
  const [operations, active, issues] = await Promise.all([
    safe("operations", () => repository.listOperations({ limit: 50 })),
    safe("active_operations", () => repository.listOperations({ active: true, limit: 200 })),
    safe("issues", () => repository.listOperationalIssues({ limit: 50 })),
  ]);
  const history = operations?.filter((operation) => operation.companyStatus === "archived" || !["queued", "running", "awaiting_review"].includes(operation.state)) ?? [];
  const counts = new Map<string, number>();
  for (const operation of history) counts.set(operation.state, (counts.get(operation.state) ?? 0) + 1);
  return (
    <>
      <div id="active-operations" className="scroll-mt-24">
        <Card title="Current work" actions={<ButtonLink href="/competitive-intelligence/issues?category=review" variant="text">Review queue</ButtonLink>}>
          <p className="mb-3 text-xs text-ink-muted">Running, queued and awaiting-review operations for active companies (up to 200). Counts are operations, not individual proposals. Empty extraction results are valid outcomes.</p>
          {active === null ? <Unavailable what="Current operations" /> : <OperationTable operations={active} issues={issues ?? []} />}
        </Card>
      </div>
      <Card title="Operation history">
        {operations === null ? <Unavailable what="Operations" /> : operations.length === 0 ? <p className="text-sm text-ink-muted">No operations recorded yet.</p> : (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              {[...counts].map(([state, count]) => <Pill key={state} tone={stateTone[state] ?? "neutral"}>{count} {state.replaceAll("_", " ")}</Pill>)}
            </div>
            <p className="mb-3 text-xs text-ink-muted">Recent completed/failed work and archived-company operations. Archived records are read-only, not current review work.</p>
            <OperationTable operations={history} issues={issues ?? []} />
          </>
        )}
      </Card>
      <Card title="Open issues" actions={<ButtonLink href="/competitive-intelligence/issues" variant="text">Open Issue Center</ButtonLink>}>
        {issues === null ? <Unavailable what="Issues" /> : (
          <DataTable
            columns={["Issue", "Company", "Stage", "Seen", "Next action"]}
            empty="No open issues."
            rows={issues.map((issue) => [issue.issueType.replaceAll("_", " "), issue.companyName ?? "–", issue.stage.replaceAll("_", " "), issue.occurrenceCount, <Link key={issue.id} href={issue.primaryActionRoute ?? `/competitive-intelligence/issues?code=${encodeURIComponent(issue.safeErrorCode ?? "")}`} className="text-brand-ink underline">Resolve / inspect</Link>])}
          />
        )}
      </Card>
    </>
  );
}

function OperationTable({ operations, issues }: { operations: CiOperation[]; issues: CiOperationalIssue[] }) {
  return <DataTable columns={["Operation / outcome", "Company", "State", "Started", "Next action"]} empty="No operations in this group." rows={operations.map((operation) => [
    <div key={operation.id}><p>{operation.operationType.replaceAll("_", " ")}</p><p className="text-xs text-ink-muted">{operation.message}</p><details className="text-xs"><summary>Technical details</summary>{operation.id}{operation.safeErrorCode ? ` · ${operation.safeErrorCode}` : ""}</details></div>,
    operation.companyId ? <Link key="company" className="text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(operation.companyId)}`}>{operation.companyName ?? "Company"}{operation.companyStatus === "archived" ? " · Archived / read-only" : ""}</Link> : "Workspace",
    operation.state.replaceAll("_", " "),
    operation.createdAt.slice(0, 16).replace("T", " "),
    <Link key="action" className="text-brand-ink underline" href={operationHref({ ...operation, resultRoute: operation.companyStatus === "archived" ? operation.resultRoute : issues.find((issue) => issue.lastOperationId === operation.id)?.primaryActionRoute ?? operation.resultRoute })}>{operation.companyStatus === "archived" ? "Inspect history" : operation.state === "awaiting_review" ? "Review" : ["failed", "blocked", "unresolved", "stale", "partially_succeeded"].includes(operation.state) ? "Resolve / inspect" : "Open result / progress"}</Link>,
  ])} />;
}

/** Policy review: the feedback aggregation, read-only. Proposals are text; nothing here applies them. */
async function PolicyReviewView() {
  const records = await safe("policy_feedback", () => getCiRepository().signals.listFeedbackEvents({ limit: 5_000 }));
  if (!records) return <Unavailable what="Feedback decisions" />;
  const report = aggregateFeedback(records);
  const markdown = renderFeedbackReportMarkdown(report);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Recorded decisions" value={String(report.totalDecisions)} hint={report.firstDecisionAt ? `Since ${report.firstDecisionAt.slice(0, 10)}` : "None yet"} />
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
        <p className="mt-4 text-xs text-ink-muted">Applying a proposal is a code change with a new policy version. Run <code>npm run db:ci:feedback-report</code> for the same list as a Markdown file.</p>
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
