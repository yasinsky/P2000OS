import { Pill } from "./primitives";
import { buyingStageLabel } from "../../lib/competitive-intelligence/stage-prior";

/** Buying stage as a neutral pill; an unknown stage says so instead of guessing. */
export function StageBadge({ slug, muted = false }: { slug: string | null | undefined; muted?: boolean }) {
  const label = buyingStageLabel(slug);
  if (!label) return <Pill>Stage unknown</Pill>;
  return <Pill tone={muted ? "neutral" : "info"}>{label}</Pill>;
}
