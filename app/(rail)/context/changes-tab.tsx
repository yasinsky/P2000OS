import { Announce } from "../../../components/rail/announce";
import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { Card, CompanyChip, EmptyState, Pill, Unavailable } from "../../../components/rail/primitives";
import { ChangeSummaryPanel } from "../../../components/rail/change-summary-panel";
import { ApiActionButton } from "../../../components/competitive-intelligence-actions";
import { listSeen, userKeyOf } from "../../../lib/competitive-intelligence/change-seen";
import { currentWorkspace, workspaceDb } from "../../../lib/workspace/server";
import { CHANGE_PERIOD_PRESETS, resolveChangePeriod, summariseCompanyChanges, type ChangePeriod, type CompanyChanges } from "../../../lib/competitive-intelligence/changes";
import { getEventRepository } from "../../../lib/competitive-intelligence/events-repository";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { logFailure } from "../../../lib/monitoring";
import { knowledgeCompanyIds, toScopeCompany } from "../../../lib/scope";

type Params = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function changesHref(params: Params, patch: { days?: number; from?: string; to?: string; onlyNew?: boolean }) {
  const query = new URLSearchParams({ tab: "changes" });
  const scope = single(params.scope);
  if (scope) query.set("scope", scope);
  if (patch.days) query.set("days", String(patch.days));
  if (patch.from && patch.to) { query.set("from", patch.from); query.set("to", patch.to); }
  if (patch.onlyNew) query.set("new", "1");
  return `/context?${query}`;
}

const dateTime = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));

function CompanyCard({ item, period, here, onlyNew, loadedAt }: { item: CompanyChanges; period: ChangePeriod; here: string; onlyNew: boolean; loadedAt: string }) {
  const { coverage } = item;
  const quiet = item.state === "none_in_period";
  const tracked = item.seenThrough !== null;
  const shown = onlyNew && tracked ? item.changes.filter((change) => change.isNew) : item.changes;
  return (
    <Card
      title={<><CompanyChip id={item.companyId} name={item.companyName} self={item.isSelf} />
        <Pill tone={item.state === "changes" ? "info" : item.state === "coverage_gap" ? "warning" : "neutral"}>
          {item.state === "changes" ? `${item.changes.length} ${item.changes.length === 1 ? "change" : "changes"}${tracked ? ` · ${item.newCount} new` : ""}` : item.state === "coverage_gap" ? "Not enough coverage to say" : "No changes in this period"}
        </Pill></>}
      actions={<Link prefetch={false} className="inline-block py-1 text-sm text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(item.companyId)}?tab=dossier`}>Open dossier</Link>}
    >
      <div className="space-y-3 px-4 py-3">
        {shown.length ? (
          <ul className="divide-y divide-line">
            {shown.map((change) => (
              <li key={change.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-medium text-ink">{change.isNew ? <Pill tone="info">New</Pill> : null} {change.description}</p>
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
        ) : onlyNew && tracked && item.changes.length ? (
          <p className="text-sm text-ink">Nothing new since you last marked this organisation as seen ({dateTime(item.seenThrough as string)}). {item.changes.length} {item.changes.length === 1 ? "change is" : "changes are"} already seen in this period.</p>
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-ink-muted">
          {tracked ? <span>Seen through {dateTime(item.seenThrough as string)}</span> : <span>Not tracking what is new yet</span>}
          <ApiActionButton className="text-brand-ink underline" endpoint="/api/v1/competitive-intelligence/changes/seen" body={{ companyIds: [item.companyId], through: loadedAt }} pendingLabel="Marking…" success={`Marked ${item.companyName} as seen. Changes recorded from now on will be labelled new.`}>{tracked ? "Mark as seen" : "Start tracking: mark as seen"}</ApiActionButton>
          <span>{coverage.monitored} monitored {coverage.monitored === 1 ? "source" : "sources"}{coverage.lastCheckedAt ? ` · last checked ${dateTime(coverage.lastCheckedAt)}` : ""}</span>
          {item.proposedInPeriod ? <Link prefetch={false} className="text-brand-ink underline" href={`/competitive-intelligence/companies/${encodeURIComponent(item.companyId)}#profile-review`}>{item.proposedInPeriod} proposed in this period, waiting for a decision</Link> : null}
          {!item.changes.length && item.olderAccepted ? <Link prefetch={false} className="text-brand-ink underline" href={`/context?tab=timeline&scope=${encodeURIComponent(item.companyId)}`}>{item.olderAccepted} earlier accepted {item.olderAccepted === 1 ? "event" : "events"} on the Timeline</Link> : null}
          {coverage.state !== "ok" && item.changes.length ? <span>{coverage.explanation}</span> : null}
          {coverage.state !== "ok" ? <Link prefetch={false} className="text-brand-ink underline" href={`/dataset?tab=sources&scope=${encodeURIComponent(item.companyId)}`}>Open sources</Link> : null}
        </div>
      </div>
    </Card>
  );
}

export async function ChangesTab({ params }: { params: Params }) {
  const now = new Date();
  const period = resolveChangePeriod({ days: single(params.days), from: single(params.from), to: single(params.to) }, now);
  const scope = single(params.scope) ?? null;
  const onlyNew = single(params.new) === "1";
  // Opening this page never marks anything seen; the marker moves only with an explicit action,
  // and only up to the moment this page was rendered.
  const loadedAt = now.toISOString();
  let items: CompanyChanges[] | null = null;
  try {
    const repository = getCiRepository();
    const all = await repository.listCompanies({ includeArchived: false });
    const inScope = new Set(knowledgeCompanyIds(scope, all.map(toScopeCompany), false));
    const companies = all.filter((company) => inScope.has(company.id) && company.category !== "industry_governance");
    const ids = companies.map((company) => company.id);
    const [events, sources, insightLists, seen] = await Promise.all([
      getEventRepository().listEvents({ companyIds: ids, states: ["accepted", "proposed"], includeArchived: false }),
      repository.listSources(undefined, { includeArchived: false }),
      Promise.all(companies.map((company) => repository.listInsights({ companyId: company.id, status: "active", limit: 30 }).catch((error) => { logFailure("page", "context.changes.insights", error); return []; }))),
      listSeen(workspaceDb(), userKeyOf(currentWorkspace().email), ids).catch((error) => { logFailure("page", "context.changes.seen", error); return new Map<string, string>(); }),
    ]);
    items = companies.map((company, index) => summariseCompanyChanges({
      insights: insightLists[index], seenThrough: seen.get(company.id) ?? null,
      company: { id: company.id, name: company.name, isSelf: company.isSelf }, period, now,
      events: events.filter((event) => event.companyId === company.id),
      sources: sources.filter((source) => source.companyId === company.id),
    })).sort((left, right) => Number(right.changes.length > 0) - Number(left.changes.length > 0) || right.changes.length - left.changes.length || left.companyName.localeCompare(right.companyName));
  } catch (error) {
    logFailure("page", "context.changes", error);
  }
  if (!items) return <Unavailable what="Changes (events need migration 0030)" />;
  const here = changesHref(params, { ...(period.days ? { days: period.days } : { from: period.from, to: period.to }), onlyNew });
  const trackedItems = items.filter((item) => item.seenThrough !== null);
  const newTotal = items.reduce((sum, item) => sum + item.newCount, 0);
  const lateTotal = items.reduce((sum, item) => sum + item.newOutsidePeriod, 0);
  const total = items.reduce((sum, item) => sum + item.changes.length, 0);
  return (
    <div className="space-y-4">
      <Card title="What changed">
        <div className="space-y-3 px-4 py-3 text-sm">
          <p className="text-ink">
            {total ? `${total} accepted ${total === 1 ? "change" : "changes"} across ${items.filter((item) => item.changes.length).length} of ${items.length} organisations` : `No accepted changes across ${items.length} ${items.length === 1 ? "organisation" : "organisations"}`} · {period.label}
          </p>
          <Announce message={`${total ? `${total} accepted ${total === 1 ? "change" : "changes"}` : "No accepted changes"} for ${period.label}`} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" aria-live="polite">
            {trackedItems.length
              ? <span className="text-ink">{newTotal} new {newTotal === 1 ? "change" : "changes"} in this period since you last marked {trackedItems.length === items.length ? "them" : `${trackedItems.length} of ${items.length} organisations`} as seen{lateTotal ? `; ${lateTotal} more recorded since are dated outside it` : ""}.</span>
              : <span className="text-ink-muted">Not tracking what is new yet. Opening this page never marks anything as seen; use Mark all as seen to start from now.</span>}
            {trackedItems.length ? <Link prefetch={false} className="text-brand-ink underline" href={changesHref(params, { ...(period.days ? { days: period.days } : { from: period.from, to: period.to }), onlyNew: !onlyNew })}>{onlyNew ? "Show all changes" : "Show only new"}</Link> : null}
            {lateTotal && period.days !== 365 ? <Link prefetch={false} className="text-brand-ink underline" href={changesHref(params, { days: 365, onlyNew })}>Widen to 365 days</Link> : null}
            <ApiActionButton className="text-brand-ink underline" endpoint="/api/v1/competitive-intelligence/changes/seen" body={{ companyIds: items.map((item) => item.companyId), through: loadedAt }} pendingLabel="Marking…" success="Marked everything shown as seen. Changes recorded from now on will be labelled new.">Mark all as seen</ApiActionButton>
          </div>
          <p className="text-xs text-ink-muted">Period is by when each event happened, not when it was recorded. Only accepted events count; proposed ones are listed separately. Nothing on this view is scored or written by AI.</p>
          <nav aria-label="Period" className="flex flex-wrap items-center gap-2">
            {CHANGE_PERIOD_PRESETS.map((days) => (
              <Link prefetch={false} key={days} href={changesHref(params, { days, onlyNew })} aria-current={period.days === days ? "true" : undefined}
                className={`rounded-full px-3 py-1 text-xs ring-1 ring-line ${period.days === days ? "bg-brand-tint text-brand-ink" : "text-ink-muted hover:text-ink"}`}>
                Last {days} days
              </Link>
            ))}
            <form method="get" action="/context" className="flex flex-wrap items-center gap-2 text-xs">
              <input type="hidden" name="tab" value="changes" />
              {scope ? <input type="hidden" name="scope" value={scope} /> : null}
              {onlyNew ? <input type="hidden" name="new" value="1" /> : null}
              <label>From <input type="date" name="from" required defaultValue={period.from} className="rounded border border-line bg-surface p-1" /></label>
              <label>To <input type="date" name="to" required defaultValue={period.to} className="rounded border border-line bg-surface p-1" /></label>
              <button type="submit" className="rounded border border-line px-2 py-1 hover:bg-subtle">Apply range</button>
            </form>
          </nav>
        </div>
      </Card>
      {items.length ? items.map((item) => <CompanyCard key={item.companyId} item={item} period={period} here={here} onlyNew={onlyNew} loadedAt={loadedAt} />) : (
        <EmptyState title="No organisations in scope" description="Add a competitor in Dataset › Companies, or widen the company scope, to see what changed." />
      )}
    </div>
  );
}
