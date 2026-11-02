import Link from "next/link";
import { buyingStageLabel } from "@/lib/competitive-intelligence/stage-prior";
import { JOURNEY_CONTENT_CROSSWALK, relatedStageHref } from "@/lib/personas/stage-crosswalk";
import { JOURNEY_STAGES } from "@/lib/personas/types";

export function PersonaStageCrosswalk() {
  return <details className="panel persona-knowledge">
    <summary>Buyer committee journey vs content targeting stages</summary>
    <p>The journey describes buyer committee work. Signals and Evidence classify content targeting. These are related concepts, not interchangeable labels. Links below filter accepted Signals by content stage across all companies; they do not filter by persona or rewrite classifications.</p>
    <dl>{JOURNEY_STAGES.map(([id, label]) => {
      const mapping = JOURNEY_CONTENT_CROSSWALK[id];
      return <div className="persona-history" key={id}><dt><strong>{label}</strong></dt><dd><p>{mapping.explanation}</p>{mapping.stages.length ? <ul>{mapping.stages.map((stage) => <li key={stage}><Link prefetch={false} className="text-link" href={relatedStageHref(stage)}>Signals: {buyingStageLabel(stage)} ↗</Link></li>)}</ul> : <p>No content-stage filter implied.</p>}</dd></div>;
    })}</dl>
  </details>;
}
