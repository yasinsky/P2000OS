import type { FunnelCoverage } from "../../lib/competitive-intelligence/signals-repository";

// Neutral, non-evaluative ramp: more content at a stage is darker, never "good" or "bad".
const segmentOpacity = [0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1];

/**
 * Where a company concentrates its content across the 8 buying stages. Counts only:
 * it states how much evidence sits at each stage and how much has no stage yet.
 */
export function FunnelCoverageBar({ coverage }: { coverage: FunnelCoverage }) {
  if (!coverage.total) {
    return <p className="text-sm text-ink-muted">No evidence yet, so there is no stage distribution. Collect a source first.</p>;
  }
  if (!coverage.classified) {
    return <p className="text-sm text-ink-muted">{coverage.total} evidence item{coverage.total === 1 ? "" : "s"}, none with a content targeting stage yet. Stages come from page-address rules and AI analysis; open an evidence item to set one. This classifies content, not persona committee contributions.</p>;
  }
  const summary = coverage.stages.filter((stage) => stage.count).map((stage) => `${stage.label} ${stage.count}`).join(", ");
  return (
    <div>
      <div
        role="img"
        aria-label={`Content targeting stage coverage: ${summary}. ${coverage.unclassified} without a stage.`}
        className="flex h-3 w-full overflow-hidden rounded-full bg-subtle"
      >
        {coverage.stages.map((stage, index) => stage.count ? (
          <span
            key={stage.slug}
            title={`${stage.label}: ${stage.count}`}
            className="h-full bg-brand"
            style={{ width: `${(stage.count / coverage.total) * 100}%`, opacity: segmentOpacity[index] }}
          />
        ) : null)}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-ink-muted sm:grid-cols-4">
        {coverage.stages.map((stage, index) => (
          <li key={stage.slug} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2 rounded-sm bg-brand" style={{ opacity: segmentOpacity[index] }} />
              {stage.label}
            </span>
            <strong className="font-medium text-ink">{stage.count}</strong>
          </li>
        ))}
        <li className="flex items-center justify-between gap-2"><span>No stage yet</span><strong className="font-medium text-ink">{coverage.unclassified}</strong></li>
      </ul>
    </div>
  );
}
