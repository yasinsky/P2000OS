import type { CompanyNarrative } from "../../../lib/competitive-intelligence/narrative";
import { Card } from "../primitives";

function Counts({ label, items }: { label: string; items: Array<{ value: string; count: number }> }) {
  return (
    <div>
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink">{items.length ? items.map((item) => `${item.value} (${item.count})`).join(", ") : <span className="text-ink-muted">None yet</span>}</dd>
    </div>
  );
}

export function NarrativeCard({ narrative }: { narrative: CompanyNarrative[] }) {
  if (!narrative.length) return null;
  return (
    <Card title="Narrative over time">
      <p className="text-xs text-ink-muted">Counts over filed Signals and events. No AI runs here, and counts include items marked AI, unreviewed.</p>
      <div className="mt-3 divide-y divide-line">
        {narrative.map((company) => (
          <section key={company.companyId} aria-label={company.companyName} className="py-3">
            <h3 className="text-sm font-medium text-ink">{company.companyName} · {company.signalCount} Signal{company.signalCount === 1 ? "" : "s"}{company.unreviewedCount ? `, ${company.unreviewedCount} unreviewed` : ""}</h3>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              <Counts label="Dominant themes" items={company.themes} />
              <Counts label="Regions" items={company.regions} />
              <Counts label="Regulations" items={company.regulations} />
              <Counts label="Events by quarter" items={company.eventsByQuarter.map((item) => ({ value: item.quarter, count: item.count }))} />
            </dl>
          </section>
        ))}
      </div>
    </Card>
  );
}
