import type { Metadata } from "next";
import { WorkingContextLink } from "../../../../components/rail/working-context-link";
import { DiscoveryBatchButton } from "../../../../components/rail/discovery-batch-button";
import { DiscoveryWorkstreamCard, type CardWorkstream } from "../../../../components/rail/discovery-workstream-card";
import { PageHeader } from "../../../../components/rail/primitives";
import { Section } from "../../../../components/ui";
import { DISCOVERY_LANES, DISCOVERY_LANE_LABELS, DISCOVERY_STATE_LABELS, isWaiting } from "../../../../lib/competitive-intelligence/discovery/lifecycle";
import { ASSET_TYPE_LABELS, type AssetType } from "../../../../lib/competitive-intelligence/discovery/gated-downloads";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";
import { DiscoveryCoverage } from "../../../../components/rail/discovery-coverage";
import { loadDiscoveryCoverage } from "../../../../lib/competitive-intelligence/discovery/coverage-server";
import { DiscoveryStartForm } from "../../../../components/rail/discovery-start-form";
import { getDiscoveryRepository } from "../../../../lib/competitive-intelligence/discovery/server";

export const metadata: Metadata = { title: "Content discovery · Market dossier" };
export const dynamic = "force-dynamic";

export default async function ContentDiscoveryPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const { company } = await searchParams;
  const repository = getDiscoveryRepository();
  const ready = await repository.ready();
  const everything = ready ? await repository.list({}) : [];
  const all = company ? everything.filter((item) => item.companyId === company) : everything;
  const companies = (await getCiRepository().listCompanies())
    .filter((item) => item.status === "active" && item.category !== "industry_governance")
    .map((item) => ({ id: item.id, name: item.name, hasWebsite: Boolean(item.websiteUrl) }));
  const staleReasons = new Map<string, string>();
  for (const item of all.filter((entry) => entry.state === "stale")) {
    const reason = (await repository.latestDetail(item.id, "mark_stale"))?.reason;
    staleReasons.set(item.id, typeof reason === "string" ? reason : "It has been waiting too long.");
  }
  const coverage = ready && !company ? await loadDiscoveryCoverage() : null;
  const surveys = new Map<string, CardWorkstream["survey"]>();
  for (const item of all.filter((entry) => entry.lane === "gated_downloads" && entry.state === "awaiting_confirm")) {
    const survey = (await repository.latestDetail(item.id, "propose"))?.survey as (Record<string, unknown> & { byType?: Record<string, number> }) | undefined;
    if (!survey) continue;
    surveys.set(item.id, {
      gated: Number(survey.gated) || 0, unclear: Number(survey.unclear) || 0, open: Number(survey.open) || 0,
      byTypeLabels: Object.entries(survey.byType ?? {}).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${count} ${(ASSET_TYPE_LABELS[type as AssetType] ?? type).toLowerCase()}`).join(", "),
      pagesRead: Number(survey.pagesRead) || 0, capped: survey.capped === true,
    });
  }
  const cards: CardWorkstream[] = all.map((item) => ({
    id: item.id, companyId: item.companyId, companyName: item.companyName ?? "Company", lane: item.lane,
    laneLabel: DISCOVERY_LANE_LABELS[item.lane], state: item.state, stateLabel: DISCOVERY_STATE_LABELS[item.state],
    candidates: (item.proposal as CardWorkstream["candidates"]).map((candidate) => ({ ...candidate, assetTypeLabel: candidate.assetType ? ASSET_TYPE_LABELS[candidate.assetType as AssetType] ?? candidate.assetType : undefined })),
    chosen: item.chosen as CardWorkstream["candidates"], dismissedReason: item.dismissedReason,
    survey: surveys.get(item.id) ?? null,
    staleReason: staleReasons.get(item.id) ?? null,
    monitoredUrl: (item.chosen[0] as { url?: string } | undefined)?.url ?? null,
  }));
  const waiting = cards.filter((card) => isWaiting(card.state));
  const decided = cards.filter((card) => !isWaiting(card.state));

  return (
    <div className="page-stack ci-page">
      <WorkingContextLink back href="/dataset?tab=sources&view=coverage" className="text-sm text-brand-ink underline">← Back to Dataset · Sources · Coverage</WorkingContextLink>
      <PageHeader
        title="Content discovery"
        description="Sources found for each company, waiting for your confirmation. Nothing is monitored until you confirm it, and anything you leave out stays out until you reopen it."
      />
      {!ready ? <p role="status" className="text-sm text-ink-muted">Content discovery needs a database update before it can be used.</p> : (
        <>
          <DiscoveryBatchButton />
          <DiscoveryStartForm companies={companies} selected={company ?? null} />
          {coverage ? <DiscoveryCoverage rows={coverage.rows} covered={coverage.covered} total={coverage.total} heading="Baseline coverage" /> : null}
          {DISCOVERY_LANES.map((lane) => {
            const items = waiting.filter((card) => card.lane === lane);
            if (!items.length) return null;
            return (
              <Section key={lane} title={DISCOVERY_LANE_LABELS[lane]} description={`${items.length} waiting`}>
                <ul className="grid gap-3">{items.map((item) => <DiscoveryWorkstreamCard key={item.id} item={item} />)}</ul>
              </Section>
            );
          })}
          {waiting.length === 0 ? <p className="text-sm text-ink-muted">Nothing is waiting for you.</p> : null}
          {decided.length ? (
            <Section title="Decided" description="Monitored, finished, left out or snoozed. Reopen any of them to look again.">
              <ul className="grid gap-3">{decided.map((item) => <DiscoveryWorkstreamCard key={item.id} item={item} />)}</ul>
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}
