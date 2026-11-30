import { scansPerMonthChange, type ScanAction, type ScanRecommendation } from "../../lib/competitive-intelligence/adaptive-cadence";
import { ApiActionButton } from "../competitive-intelligence-actions";
import { Card, Pill } from "./primitives";

const ACTION: Record<ScanAction, { label: string; tone: "neutral" | "info" | "success" | "warning" }> = {
  shorten: { label: "Would scan more often", tone: "info" },
  lengthen: { label: "Would scan less often", tone: "success" },
  keep: { label: "Already right", tone: "neutral" },
  kept_manual: { label: "Set by hand, kept", tone: "neutral" },
  no_data: { label: "Not enough dates", tone: "neutral" },
};

const every = (hours: number) => (hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} h`);

/** Shows what scanning at each source's own rhythm would change; an interval only changes when a person applies it. */
export function ScanFrequencyCard({ items }: { items: ScanRecommendation[] }) {
  if (!items.length) return null;
  const changes = items.filter((item) => item.action === "shorten" || item.action === "lengthen");
  const delta = scansPerMonthChange(items);
  return (
    <Card title="Scan frequency, if it followed each source's rhythm">
      <p className="text-xs text-ink-muted">
        Nothing changes until you choose it: each source has a button that applies its suggested interval. It shows what would change if each source were scanned about twice per gap between its publications.
        {changes.length ? ` ${changes.length} of ${items.length} sources would change, ${delta === 0 ? "with no net change in scans" : `${delta > 0 ? "adding" : "removing"} about ${Math.abs(delta)} scans a month`}.` : " No source would change."}
      </p>
      {changes.length ? (
        <ul className="mt-3 divide-y divide-line" aria-label="Sources that would change">
          {changes.map((item) => (
            <li key={item.sourceId} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-ink">{item.companyName} · {item.label}</span>
                <Pill tone={ACTION[item.action].tone}>{ACTION[item.action].label}</Pill>
                <span className="text-xs text-ink-muted">every {every(item.currentHours)} now, {every(item.recommendedHours ?? item.currentHours)} suggested</span>
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">{item.reason}</p>
              {item.recommendedHours ? (
                <ApiActionButton
                  endpoint={`/api/v1/competitive-intelligence/sources/${item.sourceId}/register`}
                  method="PATCH"
                  body={{ cadenceHours: item.recommendedHours }}
                  pendingLabel="Updating…"
                  success={`Now scanned every ${every(item.recommendedHours)}.`}
                  className="button secondary"
                >
                  Scan every {every(item.recommendedHours)} now
                </ApiActionButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
