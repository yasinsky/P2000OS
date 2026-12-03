import { RegulationCandidates } from "../../../components/rail/regulation-candidates";
import { providerKey } from "../../../lib/credentials/runtime";
import { researchPointers } from "../../../lib/competitive-intelligence/regulation-research";
import { decidedRegulations, regulationCandidates } from "../../../lib/competitive-intelligence/regulation-candidates";
import { WorkingContextLink as Link } from "../../../components/rail/working-context-link";
import { CompanyLogo } from "../../../components/company-logo";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { ArchiveSection } from "../../../components/rail/archive-controls";
import { CompanyProfileScanAction } from "../../../components/competitive-intelligence-actions";
import { AddRegulatorButton, ArchivedRegulatorsStrip, RegulatorSettingsButton, UploadUpdateButton } from "../../../components/rail/regulator-controls";
import { RegulatoryKnowledgeLinks } from "../../../components/rail/regulatory-knowledge-links";
import { loadRegulatoryConnections, type RegulatoryConnections } from "../../../lib/competitive-intelligence/regulatory-connections";
import { getEventRepository } from "../../../lib/competitive-intelligence/events-repository";
import { UpdateReviewControls } from "../../../components/rail/update-review-controls";
import { ButtonLink, Card, Pill, Unavailable, type PillTone } from "../../../components/rail/primitives";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import {
  CI_COMPLIANCE_TYPES, CI_IMPACTS, CI_REVIEW_STATUSES,
  type CiGovernanceUpdate, type CiImpact, type CiReviewStatus,
} from "../../../lib/competitive-intelligence/types";
import { logFailure } from "../../../lib/monitoring";
import { describeCadence, nextScheduledScanRun } from "../../../lib/regulator-schedule";
import { distinctJurisdictions, distinctMarkets, filterUpdates, newCountsByRegulator, regulatorsHref, sortUpdates, type RegulatorFilters } from "../../../lib/regulators-view";

const impactTone: Record<string, PillTone> = { high: "danger", medium: "warning", low: "neutral" };
const statusTone: Record<CiReviewStatus, PillTone> = { new: "info", under_review: "warning", assessed: "success", archived: "neutral" };
const statusLabel = Object.fromEntries(CI_REVIEW_STATUSES) as Record<CiReviewStatus, string>;
const impactLabel = Object.fromEntries(CI_IMPACTS) as Record<CiImpact, string>;
const complianceLabel = Object.fromEntries(CI_COMPLIANCE_TYPES) as Record<string, string>;

function hostnameOf(url: string | null) {
  if (!url) return "No website";
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function pick<T extends string>(allowed: readonly (readonly [T, string])[], value: string | undefined): T | undefined {
  return allowed.find(([id]) => id === value)?.[0];
}

async function load<T>(name: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    logFailure("page", `dataset.regulators.${name}`, error);
    return null;
  }
}

export async function RegulatorsTab({ params }: { params: Record<string, string | string[] | undefined> }) {
  const regulationScope = await loadRegulationScope();
  const filters: RegulatorFilters = {
    status: pick(CI_REVIEW_STATUSES, single(params.status)),
    impact: single(params.impact) === "unset" ? "unset" : pick(CI_IMPACTS, single(params.impact)),
    compliance: pick(CI_COMPLIANCE_TYPES, single(params.compliance)),
    jurisdiction: single(params.jurisdiction) || undefined,
    geo: single(params.geo) || undefined,
    regulator: single(params.regulator) || undefined,
    update: single(params.update) || undefined,
    showArchived: single(params.showArchived) === "1",
  };
  const repository = getCiRepository();
  const results = await Promise.all([
    load("portfolio", () => repository.listCompanyPortfolio({ category: "industry_governance" })),
    load("updates", () => repository.listGovernanceUpdates()),
  ]);
  const [portfolio, allUpdates] = results;
  const [settings, updateDates, sources] = await Promise.all([
    load("settings", () => repository.listRegulatorSettings()),
    load("update_dates", () => repository.listRegulatorUpdateDates()),
    load("sources", () => repository.listSources()),
  ]);
  const [archivedRegulators, archivedUpdates] = await Promise.all([
    load("archived_regulators", () => repository.listArchived("company", { category: "industry_governance" })),
    load("archived_updates", () => repository.listArchived("evidence", { category: "industry_governance" })),
  ]);
  if (!portfolio || !allUpdates) return <Unavailable what="Regulators" />;
  // The company scope bar compares competitors; regulators are never filtered by it.
  const regulators = portfolio;
  const inScope = allUpdates;
  const visible = sortUpdates(filterUpdates(inScope, filters));
  const newCounts = newCountsByRegulator(inScope);
  const selected = visible.find((item) => item.evidenceId === filters.update) ?? null;
  const connections = selected ? await load("connections", () => loadRegulatoryConnections(repository, getEventRepository(), selected.companyId, selected.evidenceId)) : null;
  const canRevealUpdate = !filters.showArchived || filters.regulator || filters.status || filters.impact || filters.compliance || filters.jurisdiction || filters.geo;
  const now = new Date();
  const when = (date: Date) => formatCiDate(date.toISOString());
  const toggle = (patch: Partial<RegulatorFilters>) => regulatorsHref({ ...filters, update: undefined, ...patch });
  const chip = (active: boolean) => `rounded-full px-3 py-1 text-xs ${active ? "bg-brand-tint font-medium text-brand-ink" : "bg-subtle text-ink-muted hover:text-ink"}`;

  return (
    <>
      <section aria-labelledby="regulators-title" className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="regulators-title" className="text-lg font-medium text-ink">Regulators</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">All regulators · independent of company selection. Manage regulatory and standards sources, capture updates and set your own impact/status triage.</p>
        </div>
        <div className="flex flex-wrap gap-2"><AddRegulatorButton /><UploadUpdateButton /></div>
      </section>
      <div className="space-y-6">
        {!settings ? <Unavailable what="Regulator settings and scan cadence" /> : null}
        {!updateDates ? <Unavailable what="Regulator scheduling dates" /> : null}
        {!sources ? <Unavailable what="Regulator source channels" /> : null}
        {regulationScope ? (
          // Compact by default so the regulators and their updates stay the first task; opens when something waits for a decision.
          <details className="rounded-lg border border-line bg-surface" open={regulationScope.candidates.length > 0}>
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink">
              Regulations companies mention
              <span className="ml-2 font-normal text-ink-muted">{regulationScope.candidates.length} to review · {regulationScope.tracked.length} tracked</span>
            </summary>
            <div className="px-4 pb-4"><RegulationCandidates {...regulationScope} /></div>
          </details>
        ) : null}
        <section aria-label="Regulators" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {regulators.length ? regulators.map((regulator) => {
            const active = filters.regulator === regulator.id;
            const fresh = newCounts.get(regulator.id) ?? 0;
            const setting = settings?.get(regulator.id);
            const cadence = setting?.scanCadence ?? "off";
            const dates = updateDates?.get(regulator.id) ?? [];
            const nextRun = nextScheduledScanRun(cadence, setting?.lastScheduledRunAt ?? null, now, dates);
            const scanStatus = cadence === "off"
              ? "Background scanning is off. Use Capture in Dataset to check this regulator."
              : `Last scheduled scan: ${setting?.lastScheduledRunAt ? `${formatCiDate(setting.lastScheduledRunAt)}${setting.lastScheduledRunSummary ? ` (${setting.lastScheduledRunSummary})` : ""}` : "none yet"}. Next: ${nextRun ? when(nextRun) : "—"}.`;
            const channels = [...new Set((sources ?? []).filter((source) => source.companyId === regulator.id && source.enabled).map((source) => source.sourceType.replaceAll("_", " ")))];
            const notMonitoring = Boolean(sources) && channels.length === 0 && cadence !== "off";
            return (
              <div key={regulator.id} className={`rounded-xl bg-surface p-4 shadow-sm ring-1 ${active ? "ring-2 ring-brand" : "ring-line"}`}>
                <div className="flex items-center gap-2">
                  <Link prefetch={false} href={toggle({ regulator: active ? undefined : regulator.id })} aria-current={active ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-3">
                    <CompanyLogo name={regulator.name} logoUrl={regulator.logoUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{regulator.name}{setting?.shortCode ? <span className="ml-1.5 text-xs font-normal text-ink-muted">{setting.shortCode}</span> : null}</p>
                      <p className="text-xs text-ink-muted">Regulator{setting?.jurisdiction ? ` · ${setting.jurisdiction}` : ""} · {regulator.evidenceCount} item{regulator.evidenceCount === 1 ? "" : "s"} · {regulator.latestSuccessfulUpdateAt ? `Updated ${formatCiDate(regulator.latestSuccessfulUpdateAt)}` : "Not scanned yet"}</p>
                    </div>
                    {fresh ? <Pill tone="info">{fresh} new</Pill> : null}
                  </Link>
                  {settings && sources && updateDates ? <RegulatorSettingsButton data={{
                    id: regulator.id, name: regulator.name, expectedUpdatedAt: regulator.updatedAt,
                    shortCode: setting?.shortCode ?? "", jurisdiction: setting?.jurisdiction ?? "", websiteUrl: regulator.websiteUrl ?? "",
                    scanCadence: cadence, channels, updateCount: regulator.evidenceCount, scanStatus,
                  }} /> : null}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  {channels.map((channel) => <span key={channel} className="rounded border border-line px-1.5 py-0.5 text-[11px]">{channel}</span>)}
                  {notMonitoring ? <Link prefetch={false} href={`/competitive-intelligence/companies/${regulator.id}?tab=sources`} className="ml-auto rounded bg-warning-tint px-1.5 py-0.5 text-[11px] font-medium text-warning" title="A schedule is set, but this regulator has no enabled sources, so nothing is checked.">Not monitoring: add sources</Link> : settings && updateDates ? <span className="ml-auto rounded bg-subtle px-1.5 py-0.5 text-[11px]" title={scanStatus}>Scan: {describeCadence(cadence, dates)}</span> : <span className="text-warning">Scan cadence unavailable</span>}
                </div>
                {regulator.scanState === "failed" ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-tint px-3 py-2 text-xs text-warning">
                    <span>The last scan didn&apos;t finish.</span>
                    <CompanyProfileScanAction companyId={regulator.id} hasScans label="Retry scan" />
                  </div>
                ) : null}
                <div className="mt-2 flex items-center justify-between text-xs text-ink-muted">
                  <span>{hostnameOf(regulator.websiteUrl)}</span>
                  <Link prefetch={false} href={`/competitive-intelligence/companies/${regulator.id}`} className="text-brand-ink hover:underline">Manage</Link>
                </div>
              </div>
            );
          }) : (
            <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-8 text-center text-sm text-ink-muted sm:col-span-2 lg:col-span-3">
              No regulators yet. Add an industry body, authority or standards setter to start collecting its official updates.
            </div>
          )}
        </section>

        {archivedRegulators ? <ArchivedRegulatorsStrip items={archivedRegulators.map((item) => ({ id: item.id, name: item.title }))} /> : <Unavailable what="Archived regulators" />}

        <Card title="Filter updates" actions={(filters.status || filters.impact || filters.compliance || filters.jurisdiction || filters.geo || filters.regulator || filters.showArchived) ? <Link prefetch={false} className="text-xs text-brand-ink hover:underline" href={regulatorsHref({})}>Clear filters</Link> : undefined}>
          <div className="space-y-3">
            {([
              ["Status", CI_REVIEW_STATUSES.map(([id, label]) => ({ id, label, active: filters.status === id, patch: { status: filters.status === id ? undefined : id } as Partial<RegulatorFilters> }))],
              ["Impact", [...CI_IMPACTS, ["unset", "Not set"] as const].map(([id, label]) => ({ id, label, active: filters.impact === id, patch: { impact: filters.impact === id ? undefined : id } as Partial<RegulatorFilters> }))],
              ["Type", CI_COMPLIANCE_TYPES.map(([id, label]) => ({ id, label, active: filters.compliance === id, patch: { compliance: filters.compliance === id ? undefined : id } as Partial<RegulatorFilters> }))],
              ...(distinctMarkets(inScope).length ? [["Market", distinctMarkets(inScope).map(({ id, label }) => ({ id, label, active: filters.geo === id, patch: { geo: filters.geo === id ? undefined : id } as Partial<RegulatorFilters> }))] as const] : []),
              ...(distinctJurisdictions(inScope).length ? [["Jurisdiction", distinctJurisdictions(inScope).map((id) => ({ id, label: id, active: filters.jurisdiction === id, patch: { jurisdiction: filters.jurisdiction === id ? undefined : id } as Partial<RegulatorFilters> }))] as const] : []),
            ] as const).map(([label, options]) => (
              <div key={label}>
                <p className="mb-1.5 text-xs font-medium text-ink-muted">{label}</p>
                <div className="flex flex-wrap gap-1.5">
                  {options.map((option) => <Link prefetch={false} key={option.id} href={toggle(option.patch)} aria-current={option.active ? "true" : undefined} className={chip(option.active)}>{option.label}</Link>)}
                </div>
              </div>
            ))}
            {!filters.status ? <Link prefetch={false} href={toggle({ showArchived: !filters.showArchived })} className="inline-block text-xs text-brand-ink hover:underline">{filters.showArchived ? "Hide archived updates" : "Show archived updates"}</Link> : null}
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <Card title={`Updates · ${visible.length}`}>
              {visible.length ? (
                <ul className="divide-y divide-line">
                  {visible.map((item) => (
                    <li key={item.evidenceId}>
                      <Link prefetch={false} href={regulatorsHref({ ...filters, update: item.evidenceId })} aria-current={item.evidenceId === filters.update ? "true" : undefined} className={`block py-3 hover:bg-subtle ${item.evidenceId === filters.update ? "bg-brand-tint/40" : ""}`}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 text-sm font-medium text-ink">{item.title}</p>
                          <div className="flex flex-wrap gap-1.5">
                            <Pill tone={statusTone[item.reviewStatus]}>{statusLabel[item.reviewStatus]}</Pill>
                            {item.impact ? <Pill tone={impactTone[item.impact]}>{impactLabel[item.impact]} impact</Pill> : null}
                          </div>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {item.companyName} · {formatCiDate(item.publishedAt ?? item.retrievedAt)}
                          {item.jurisdiction ? ` · ${item.jurisdiction}` : ""}{item.complianceType ? ` · ${complianceLabel[item.complianceType]}` : ""}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="py-6 text-center text-sm text-ink-muted">{inScope.length ? <>No updates match these filters. <Link prefetch={false} className="text-brand-ink hover:underline" href={regulatorsHref({})}>Clear filters</Link></> : "No regulatory updates have been collected yet. Capture a regulator from Dataset to start."}</p>}
            </Card>
          </div>
          <div className="space-y-6 lg:col-span-2">
            <UpdateDetail item={selected} connections={connections} scope={single(params.scope)} />
            {regulators.length ? <ButtonLink href="/exploration?tab=statements&view=regulators">Ask about regulators in Exploration</ButtonLink> : null}
          </div>
        </div>
        {filters.update && !selected ? <p role="status" className="text-sm text-warning">The selected update is unavailable or hidden by these filters.{canRevealUpdate ? <> <Link prefetch={false} href={regulatorsHref({ update: filters.update, showArchived: true })} className="underline">Show it without update filters</Link>.</> : null}</p> : null}
        {archivedUpdates ? <ArchiveSection entity="evidence" items={archivedUpdates} title="Archived updates" /> : <Unavailable what="Archived updates" />}
        {archivedRegulators ? <ArchiveSection entity="company" items={archivedRegulators} title="Archived regulators" /> : null}
      </div>
    </>
  );
}

async function loadRegulationScope() {
  try {
    const repository = getCiRepository();
    const [signals, regulations, pointers, research] = await Promise.all([repository.signals.listAcceptedStatements(), repository.listRegulations(), repository.entities.formatPointers().catch(() => new Map<string, Array<{ name: string; statements: number }>>()), repository.entities.listRegulationResearch().catch(() => new Map())]);
    const decided = new Set(regulations.map((item) => item.slug));
    const found = regulationCandidates(signals, decided);
    // Names AI proposed that the patterns did not find; a failure only drops them.
    const proposals = await repository.entities.listRegulationProposals(decided).catch(() => []);
    const listed = new Set(found.map((item) => item.slug));
    // What each researched name involves, read from its explanation: a pointer, never a decision.
    const involved = researchPointers(research);
    return {
      candidates: [
        ...found,
        ...proposals.filter((item) => !listed.has(item.slug)).map((item) => ({ slug: item.slug, name: item.name, kind: item.kind, mentions: 1, companies: [item.companyName], proposal: { excerpt: item.excerpt, confidence: item.confidence } })),
      ].map((candidate) => ({ ...candidate, research: research.get(candidate.slug) ? { summary: research.get(candidate.slug)!.summary, sources: research.get(candidate.slug)!.sources, involves: (involved.get(candidate.slug) ?? []).map((pointer) => pointer.name) } : undefined })),
      decided: decidedRegulations(signals, regulations, (slug) => {
        const stored = research.get(slug);
        return stored ? { summary: stored.summary, sources: stored.sources, involves: (involved.get(slug) ?? []).map((pointer) => pointer.name) } : undefined;
      }),
      researchAvailable: Boolean(providerKey("tavily")),
      tracked: regulations.filter((item) => item.state === "tracked" && item.kind === "regulation").map((item) => item.name),
      certifications: regulations.filter((item) => item.state === "tracked" && item.kind === "certification").map((item) => item.name),
      formats: regulations.filter((item) => item.state === "tracked" && item.kind === "format").map((item) => ({ name: item.name, with: [...new Set([
        ...(pointers.get(item.slug) ?? []).map((pointer) => pointer.name),
        ...[...involved].filter(([, list]) => list.some((pointer) => pointer.slug === item.slug)).map(([source]) => research.get(source)?.name ?? source),
      ])].slice(0, 5) })),
    };
  } catch {
    return null;
  }
}

function UpdateDetail({ item, connections, scope }: { item: CiGovernanceUpdate | null; connections: RegulatoryConnections | null; scope?: string }) {
  if (!item) return <Card title="Update detail"><p className="py-6 text-center text-sm text-ink-muted">Select an update to read it and set its impact and status.</p></Card>;
  const rows: [string, string | null][] = [
    ["Regulator", item.companyName],
    ["Published", item.publishedAt ? formatCiDate(item.publishedAt) : null],
    ["Effective", item.effectiveDate ? formatCiDate(item.effectiveDate) : null],
    ["Jurisdiction", item.jurisdiction],
    ["Applies to", item.applicability],
    ["What should change", item.implications.join(" ") || null],
    ["Type", item.complianceType ? complianceLabel[item.complianceType] : null],
    ["Source", item.sourceLabel ? `${item.sourceLabel}${item.isOfficialSource ? " (official)" : ""}` : item.isOfficialSource ? "Official source" : null],
  ];
  return (
    <Card title="Update detail">
      <h3 className="text-sm font-medium text-ink">{item.title}</h3>
      {item.summary ? <p className="mt-2 text-sm text-ink-muted">{item.summary}</p> : <p className="mt-2 text-sm text-ink-muted">Summary will appear once the file is processed. The original text is preserved in the evidence record.</p>}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="contents"><dt className="text-ink-muted">{label}</dt><dd className="text-ink">{value}</dd></div>
        ))}
      </dl>
      {item.categories.length ? <div className="mt-3 flex flex-wrap gap-1.5">{item.categories.map((name) => <Pill key={name}>{name}</Pill>)}</div> : null}
      <div className="mt-4 border-t border-line pt-4">
        <UpdateReviewControls key={`${item.evidenceId}:${item.reviewStatus}:${item.impact}`} evidenceId={item.evidenceId} status={item.reviewStatus} impact={item.impact} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <ButtonLink href={`/competitive-intelligence/evidence/${item.evidenceId}`} variant="outlined">Open evidence in Exploration</ButtonLink>
        {item.insightId ? <ButtonLink href={`/competitive-intelligence/insights/${item.insightId}`} variant="outlined">Open insight</ButtonLink> : null}
        {item.originalUrl ? <a href={item.originalUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full px-4 text-sm font-medium text-brand-ink hover:bg-brand-tint">View on source site</a> : null}
      </div>
      <div className="mt-4"><RegulatoryKnowledgeLinks evidenceId={item.evidenceId} companyId={item.companyId} connections={connections} scope={scope} /></div>
    </Card>
  );
}
