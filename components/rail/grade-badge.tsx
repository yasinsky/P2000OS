import { Pill } from "./primitives";

/**
 * Two-axis source grade (framework D1), shown as "C2" with a plain-language tooltip.
 * Always neutral: a grade says how to treat a source, never whether it is good or bad.
 */
export function GradeBadge({
  code,
  explanation,
  origin,
}: {
  code: string;
  explanation: string;
  origin: "override" | "recorded" | "default";
}) {
  const title = origin === "override" ? `${explanation} Grade set manually.` : explanation;
  return (
    <span title={title} aria-label={`Source grade ${code}: ${title}`} className="inline-flex items-center gap-1">
      <Pill>{code}</Pill>
      {origin === "override" ? <span className="text-xs text-ink-muted">manual</span> : null}
    </span>
  );
}
