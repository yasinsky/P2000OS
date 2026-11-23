import type { CadenceStatus } from "../../../lib/competitive-intelligence/cadence";
import type { CompanyCadence } from "../../../lib/competitive-intelligence/company-cadence";
import { Card, Pill } from "../primitives";

export interface RhythmCompany {
  id: string;
  name: string;
  isSelf: boolean;
  rhythm: CompanyCadence;
}

const STATUS: Record<CadenceStatus, { label: string; tone: "neutral" | "info" | "success" | "warning" }> = {
  regular: { label: "Steady", tone: "info" },
  burst: { label: "Faster than usual", tone: "success" },
  silent: { label: "Quiet", tone: "warning" },
  insufficient: { label: "Too few dated items", tone: "neutral" },
};

const day = (value: string | null) => value ?? "never";

export function RhythmCard({ companies }: { companies: RhythmCompany[] }) {
  if (!companies.length) return null;
  return (
    <Card title="Publishing rhythm">
      <p className="text-xs text-ink-muted">
        How often each company publishes, from the dates of its listed and dated pages. Quiet means nothing new since the last time its pages were fetched, and is never claimed for a page that was not fetched recently.
      </p>
      <ul className="mt-3 divide-y divide-line" aria-label="Publishing rhythm by company">
        {companies.map(({ id, name, isSelf, rhythm }) => {
          const { company, sections } = rhythm;
          const status = STATUS[company.status];
          const quietPlaces = sections.filter((section) => section.cadence.status === "silent").length;
          return (
            <li key={id} className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium text-ink">{name}{isSelf ? " (your company)" : ""}</h3>
                <Pill tone={status.tone}>{status.label}</Pill>
              </div>
              {company.summary ? <p className="mt-1 text-sm text-ink">{company.summary}</p> : <p className="mt-1 text-sm text-ink-muted">No dated items on record yet.</p>}
              {company.days ? (
                <p className="mt-1 text-xs text-ink-muted">
                  {company.days} publishing day{company.days === 1 ? "" : "s"} on record, latest {day(company.lastAt)}
                  {sections.length > 1 ? ` · ${sections.length} places${quietPlaces ? `, ${quietPlaces} quiet on their own` : ""}` : ""}
                  {company.status === "burst" && company.expectedRecent !== null ? ` · ${company.recentItems} items in 30 days, about ${company.expectedRecent} expected` : ""}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
