import { describeAffinity } from "../../lib/geo-view";
import type { ResolvedAffinity } from "../../lib/competitive-intelligence/geo-signals";
import { Pill } from "./primitives";

/** Where a piece of content is aimed, with strength shown in the wording and the reason on hover. */
export function GeoPill({ resolved }: { resolved: ResolvedAffinity | undefined }) {
  if (!resolved || resolved.status === "unknown") return null;
  const { label, tone, hint } = describeAffinity(resolved);
  return <span title={hint} aria-label={`Market: ${label}. ${hint}`}><Pill tone={tone}>{label}</Pill></span>;
}

/** Source language as a short tag; shown only for non-English material. */
export function LanguagePill({ tag }: { tag: string | null | undefined }) {
  if (!tag || tag === "en") return null;
  return <span title={`Written in ${tag.toUpperCase()}. English summary and translated excerpts are machine-generated; the source text is kept.`}><Pill>{tag.toUpperCase()}</Pill></span>;
}
