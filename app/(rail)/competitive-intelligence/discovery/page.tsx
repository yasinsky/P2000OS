import type { Metadata } from "next";
import { WorkingContextLink } from "../../../../components/rail/working-context-link";
import { DiscoveryBatchButton } from "../../../../components/rail/discovery-batch-button";
import { DiscoveryWorkstreamCard } from "../../../../components/rail/discovery-workstream-card";
import { PageHeader } from "../../../../components/rail/primitives";
import { Section } from "../../../../components/ui";
import { DISCOVERY_LANES, DISCOVERY_LANE_LABELS, isWaiting } from "../../../../lib/competitive-intelligence/discovery/lifecycle";
import { loadDiscoveryCards } from "../../../../lib/competitive-intelligence/discovery/cards-server";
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
  const cards = (ready ? await loadDiscoveryCards({ companyId: company }) : null) ?? [];
  const companies = (await getCiRepository().listCompanies())
    .filter((item) => item.status === "active" && item.category !== "industry_governance")
    .map((item) => ({ id: item.id, name: item.name, hasWebsite: Boolean(item.websiteUrl) }));
  const coverage = ready && !company ? await loadDiscoveryCoverage() : null;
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
