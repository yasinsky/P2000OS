import { Pill } from "./primitives";
import { CI_CLAIM_TYPE_LABELS, CI_RELIABILITY_LABELS, describeGradeCode } from "../../lib/competitive-intelligence/grade-text";

/**
 * Two-axis source grade (framework D1), shown as "C2" with a plain-language hint on hover or focus.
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
  const title = `${code}: ${describeGradeCode(code)}. ${explanation}${origin === "override" ? " Grade set manually." : ""}`;
  return (
    <span title={title} tabIndex={0} aria-label={`Source grade ${code}: ${title}`} className="inline-flex cursor-help items-center gap-1">
      <Pill>{code}</Pill>
      {origin === "override" ? <span className="text-xs text-ink-muted">manual</span> : null}
    </span>
  );
}

/** What the letter and the digit of a grade mean, so nobody has to remember. */
export function GradeKey() {
  return (
    <details className="mb-3 text-xs text-ink-muted">
      <summary className="cursor-pointer">What do the grades mean?</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="font-medium text-ink">Letter: who published it</p>
          <ul className="mt-1 grid gap-0.5">{Object.entries(CI_RELIABILITY_LABELS).map(([letter, label]) => <li key={letter}><span className="font-medium text-ink">{letter}</span> · {label}</li>)}</ul>
        </div>
        <div>
          <p className="font-medium text-ink">Digit: what kind of statement it usually carries</p>
          <ul className="mt-1 grid gap-0.5">{Object.entries(CI_CLAIM_TYPE_LABELS).map(([digit, label]) => <li key={digit}><span className="font-medium text-ink">{digit}</span> · {label}</li>)}</ul>
        </div>
      </div>
      <p className="mt-2">A grade says how to treat a source, not whether it is good. Hover a grade for its meaning.</p>
    </details>
  );
}
