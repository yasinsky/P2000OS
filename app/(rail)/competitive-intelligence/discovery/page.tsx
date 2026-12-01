import type { Metadata } from "next";
import { DiscoveryBatchButton } from "../../../../components/rail/discovery-batch-button";
import { DiscoveryWorkstreamCard, type CardWorkstream } from "../../../../components/rail/discovery-workstream-card";
import { PageHeader } from "../../../../components/rail/primitives";
import { Section } from "../../../../components/ui";
import { DISCOVERY_LANES, DISCOVERY_LANE_LABELS, DISCOVERY_STATE_LABELS, isWaiting } from "../../../../lib/competitive-intelligence/discovery/lifecycle";
import { getDiscoveryRepository } from "../../../../lib/competitive-intelligence/discovery/server";

export const metadata: Metadata = { title: "Content discovery · Market dossier" };
export const dynamic = "force-dynamic";

export default async function ContentDiscoveryPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const { company } = await searchParams;
  const repository = getDiscoveryRepository();
  const ready = await repository.ready();
  const all = ready ? await repository.list({ companyId: company }) : [];
  const cards: CardWorkstream[] = all.map((item) => ({
    id: item.id, companyId: item.companyId, companyName: item.companyName ?? "Company", lane: item.lane,
    laneLabel: DISCOVERY_LANE_LABELS[item.lane], state: item.state, stateLabel: DISCOVERY_STATE_LABELS[item.state],
    candidates: item.proposal as CardWorkstream["candidates"], dismissedReason: item.dismissedReason,
    monitoredUrl: (item.chosen[0] as { url?: string } | undefined)?.url ?? null,
  }));
  const waiting = cards.filter((card) => isWaiting(card.state));
  const decided = cards.filter((card) => !isWaiting(card.state));

  return (
    <div className="page-stack ci-page">
      <PageHeader
        title="Content discovery"
        description="Sources found for each company, waiting for your confirmation. Nothing is monitored until you confirm it, and anything you leave out stays out until you reopen it."
      />
      {!ready ? <p role="status" className="text-sm text-ink-muted">Content discovery needs a database update before it can be used.</p> : (
        <>
          <DiscoveryBatchButton />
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
