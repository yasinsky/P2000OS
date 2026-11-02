import Link from "next/link";
import type { CiInsight } from "../lib/competitive-intelligence/types";
import type { StakeholderHeadline } from "../lib/competitive-intelligence/stakeholder-brief";

export function StakeholderHeadlineCard({
  headline,
  insight,
}: {
  headline: StakeholderHeadline;
  insight: CiInsight | null;
}) {
  return (
    <div className="ci-record-card">
      <h3>{headline.title}</h3>
      <p>{headline.summary}</p>
      {insight ? (
        <Link prefetch={false} className="ci-open-link" href={`/competitive-intelligence/insights/${insight.id}`}>
          See full analysis →
        </Link>
      ) : null}
    </div>
  );
}
