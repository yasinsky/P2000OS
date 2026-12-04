import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { Card, CompanyChip, EmptyState, Pill, Unavailable } from "../../../components/rail/primitives";
import { ChangeSummaryPanel } from "../../../components/rail/change-summary-panel";
import { CHANGE_PERIOD_PRESETS, resolveChangePeriod, summariseCompanyChanges, type ChangePeriod, type CompanyChanges } from "../../../lib/competitive-intelligence/changes";
import { getEventRepository } from "../../../lib/competitive-intelligence/events-repository";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { logFailure } from "../../../lib/monitoring";
import { knowledgeCompanyIds, toScopeCompany } from "../../../lib/scope";

type Params = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function changesHref(params: Params, patch: { days?: number; from?: string; to?: string }) {
  const query = new URLSearchParams({ tab: "changes" });
  const scope = single(params.scope);
  if (scope) query.set("scope", scope);
  if (patch.days) query.set("days", String(patch.days));
  if (patch.from && patch.to) { query.set("from", patch.from); query.set("to", patch.to); }
  return `/context?${query}`;
}

const dateTime = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));

function CompanyCard({ item, period, here }: { item: CompanyChanges; period: ChangePeriod; here: string }) {
  const { coverage } = item;
  const quiet = item.state === "none_in_period";
  return (
    <Card
      title={<><CompanyChip id={item.companyId} name={item.companyName} self={item.isSelf} />
        <Pill tone={item.state === "changes" ? "info" : item.state === "coverage_gap" ? "warning" : "neutral"}>
          {item.state === "changes" ? `${item.changes.length} ${item.changes.length === 1 ? "change" : "changes"}` : item.state === "coverage_gap" ? "Not enough coverage to say" : "No changes in this period"}
        </Pill></>}
      actions={<Link prefetch={false} className="inline-block py-1 text-sm text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(item.companyId)}?tab=dossier`}>Open dossier</Link>}
    >
      <div className="space-y-3 px-4 py-3">
        {item.changes.length ? (
          <ul className="divide-y divide-line">
            {item.changes.map((change) => (
              <li key={change.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-medium text-ink">{change.description}</p>
                <p className="text-xs text-ink-muted">
                  {change.typeLabel} · {change.datePrecision === "month" ? "Happened in " : "Happened "}
                  {new Intl.DateTimeFormat("en-GB", { day: change.datePrecision === "day" ? "numeric" : undefined, month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${change.eventDate}T00:00:00Z`))}
                  {change.futureDated ? " (scheduled, not yet happened)" : ""} · Recorded {dateTime(change.discoveredAt)}
                </p>
                {change.mentions > 1 ? (
                  <p className="text-xs text-ink-muted">
                    Reported {change.mentions} times; merged into one change with all {change.evidence.length} {change.evidence.length === 1 ? "source" : "sources"} kept.
                    {change.alsoDescribedAs.length ? ` Also worded: ${change.alsoDescribedAs.map((text) => `“${text}”`).join(", ")}.` : ""}
                  </p>
                ) : null}
                <p className="flex flex-wrap items-center gap-2 text-xs">
                  <Pill tone={change.status.tone}>{change.status.label}</Pill>
                  {change.status.hint ? <span className="text-ink-muted">{change.status.hint}</span> : null}
                </p>
                <p className="text-xs">
                  {change.implication
                    ? <><span className="font-medium text-ink">Why it may matter</span> <span className="text-ink-muted">(recorded at extraction, not verified{change.implication.confidence ? `, ${change.implication.confidence.toLowerCase()} confidence` : ""})</span>: {change.implication.text}</>
                    : <span className="text-ink-muted">No implication was recorded for this change. Write your own in the summary below.</span>}
                </p>
                {change.evidence.length ? (
                  <ul className="space-y-1 text-xs">
                    {change.evidence.slice(0, 3).map((evidence) => (
                      <li key={evidence.evidenceId} className="border-l-2 border-line pl-2">
                        “{evidence.excerpt}”{" "}
                        <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/evidence/${encodeURIComponent(evidence.evidenceId)}`}>Source · {evidence.title ?? "captured evidence"}</Link>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-ink-muted">No stored evidence is cited. This change is on the Timeline but a dossier cannot rely on it.</p>}
                <p className="text-xs">
                  <Link prefetch={false} className="inline-block py-1.5 text-brand-ink underline" href={`/context?tab=timeline&scope=${encodeURIComponent(item.companyId)}&event=${encodeURIComponent(change.id)}&returnTo=${encodeURIComponent(here)}`}>View event on Timeline</Link>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink">
            {quiet ? `No accepted changes between ${period.from} and ${period.to}. ` : "No accepted changes were recorded in this period, and that cannot be read as quiet. "}
            <span className="text-ink-muted">{coverage.explanation}</span>
          </p>
        )}
        {item.changes.length ? <ChangeSummaryPanel companyId={item.companyId} companyName={item.companyName} periodLabel={period.label} periodKey={`${period.from}_${period.to}`} changes={item.changes} coverage={{ state: coverage.state, explanation: coverage.explanation }} /> : null}
        {item.insights.length ? (
          <div className="space-y-1 border-t border-line pt-3 text-xs">
            <p className="font-medium text-ink">Ranked insights in this period <span className="font-normal text-ink-muted">(the dossier&apos;s What is changing now also draws on these)</span></p>
            <ul className="space-y-1">
              {item.insights.map((insight) => (
                <li key={insight.id}>
                  <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/insights/${encodeURIComponent(insight.id)}`}>{insight.title}</Link>
                  <span className="text-ink-muted"> · {insight.confidence} confidence{insight.assumptions ? ` · rests on ${insight.assumptions} ${insight.assumptions === 1 ? "assumption" : "assumptions"}` : ""}</span>
                  {insight.implication ? <span>: {insight.implication}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-ink-muted">
          <span>{coverage.monitored} monitored {coverage.monitored === 1 ? "source" : "sources"}{coverage.lastCheckedAt ? ` · last checked ${dateTime(coverage.lastCheckedAt)}` : ""}</span>
          {item.proposedInPeriod ? <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(item.companyId)}#profile-review`}>{item.proposedInPeriod} proposed in this period, waiting for a decision</Link> : null}
          {!item.changes.length && item.olderAccepted ? <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline&scope=${encodeURIComponent(item.companyId)}`}>{item.olderAccepted} earlier accepted {item.olderAccepted === 1 ? "event" : "events"} on the Timeline</Link> : null}
          {coverage.state !== "ok" && item.changes.length ? <span>{coverage.explanation}</span> : null}
          {coverage.state !== "ok" ? <Link prefetch={false} className="text-brand-ink underline" href={`/dataset?tab=sources&scope=${encodeURIComponent(item.companyId)}`}>Open sources</Link> : null}
        </p>
      </div>
    </Card>
  );
}

export async function ChangesTab({ params }: { params: Params }) {
  const now = new Date();
  const period = resolveChangePeriod({ days: single(params.days), from: single(params.from), to: single(params.to) }, now);
  const scope = single(params.scope) ?? null;
  let items: CompanyChanges[] | null = null;
  try {
    const repository = getCiRepository();
    const all = await repository.listCompanies({ includeArchived: false });
    const inScope = new Set(knowledgeCompanyIds(scope, all.map(toScopeCompany), false));
    const companies = all.filter((company) => inScope.has(company.id) && company.category !== "industry_governance");
    const ids = companies.map((company) => company.id);
    const [events, sources, insightLists] = await Promise.all([
      getEventRepository().listEvents({ companyIds: ids, states: ["accepted", "proposed"], includeArchived: false }),
      repository.listSources(undefined, { includeArchived: false }),
      Promise.all(companies.map((company) => repository.listInsights({ companyId: company.id, status: "active", limit: 30 }).catch((error) => { logFailure("page", "context.changes.insights", error); return []; }))),
    ]);
    items = companies.map((company, index) => summariseCompanyChanges({
      insights: insightLists[index],
      company: { id: company.id, name: company.name, isSelf: company.isSelf }, period, now,
      events: events.filter((event) => event.companyId === company.id),
      sources: sources.filter((source) => source.companyId === company.id),
    })).sort((left, right) => Number(right.changes.length > 0) - Number(left.changes.length > 0) || right.changes.length - left.changes.length || left.companyName.localeCompare(right.companyName));
  } catch (error) {
    logFailure("page", "context.changes", error);
  }
  if (!items) return <Unavailable what="Changes (events need migration 0030)" />;
  const here = changesHref(params, period.days ? { days: period.days } : { from: period.from, to: period.to });
  const total = items.reduce((sum, item) => sum + item.changes.length, 0);
  return (
    <div className="space-y-4">
      <Card title="What changed">
        <div className="space-y-3 px-4 py-3 text-sm">
          <p role="status" className="text-ink">
            {total ? `${total} accepted ${total === 1 ? "change" : "changes"} across ${items.filter((item) => item.changes.length).length} of ${items.length} organisations` : `No accepted changes across ${items.length} ${items.length === 1 ? "organisation" : "organisations"}`} · {period.label}
          </p>
          <p className="text-xs text-ink-muted">Period is by when each event happened, not when it was recorded. Only accepted events count; proposed ones are listed separately. Nothing on this view is scored or written by AI.</p>
          <nav aria-label="Period" className="flex flex-wrap items-center gap-2">
            {CHANGE_PERIOD_PRESETS.map((days) => (
              <Link prefetch={false} key={days} href={changesHref(params, { days })} aria-current={period.days === days ? "true" : undefined}
                className={`rounded-full px-3 py-1 text-xs ring-1 ring-line ${period.days === days ? "bg-brand-tint text-brand-ink" : "text-ink-muted hover:text-ink"}`}>
                Last {days} days
              </Link>
            ))}
            <form method="get" action="/context" className="flex flex-wrap items-center gap-2 text-xs">
              <input type="hidden" name="tab" value="changes" />
              {scope ? <input type="hidden" name="scope" value={scope} /> : null}
              <label>From <input type="date" name="from" required defaultValue={period.from} className="rounded border border-line bg-surface p-1" /></label>
              <label>To <input type="date" name="to" required defaultValue={period.to} className="rounded border border-line bg-surface p-1" /></label>
              <button type="submit" className="rounded border border-line px-2 py-1 hover:bg-subtle">Apply range</button>
            </form>
          </nav>
        </div>
      </Card>
      {items.length ? items.map((item) => <CompanyCard key={item.companyId} item={item} period={period} here={here} />) : (
        <EmptyState title="No organisations in scope" description="Add a competitor in Dataset › Companies, or widen the company scope, to see what changed." />
      )}
    </div>
  );
}
