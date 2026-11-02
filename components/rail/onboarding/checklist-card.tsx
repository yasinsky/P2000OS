import Link from "next/link";
import type { OnboardingStatus } from "../../../lib/competitive-intelligence/onboarding";
import { buttonClass } from "../primitives";

/**
 * Shown on Dataset and Context until the five checks pass (then onboarding is marked
 * complete in ci_onboarding_state and the card stays hidden). The checks are
 * recomputed from stored records on every render.
 */
export function OnboardingChecklistCard({ status }: { status: OnboardingStatus | null }) {
  if (!status || status.completedAt || status.allMet) return null;
  const required = status.checks.filter((check) => !check.optional);
  const done = required.filter((check) => check.met).length;
  return (
    <section aria-label="Onboarding checklist" className="mb-6 rounded-xl bg-brand-tint/60 p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-ink">Set up your market view · {done} of {required.length}</h2>
          <p className="text-xs text-ink-muted">Your company first, then its sources and competitors, then the first view of your market.</p>
        </div>
        <Link prefetch={false} href={`/onboarding?step=${status.resumeStep}`} className={buttonClass("filled")}>{done ? "Continue setup" : "Start setup"}</Link>
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {status.checks.map((check, index) => (
          <li key={check.id}>
            <Link prefetch={false} href={`/onboarding?step=${index + 1}`} className="flex items-start gap-2 rounded-lg bg-surface px-3 py-2 text-xs hover:ring-1 hover:ring-line-strong" title={check.detail}>
              <span aria-hidden="true" className={check.met ? "text-success" : "text-ink-muted"}>{check.met ? "✓" : "○"}</span>
              <span className="min-w-0">
                <span className={`block ${check.met ? "text-ink-muted line-through" : "text-ink"}`}>{check.label}{check.optional ? " (optional)" : ""}</span>
                {!check.met ? <span className="block text-ink-muted">{check.pending ? "Pending: timeline not available yet" : check.detail}</span> : null}
              </span>
              <span className="sr-only">{check.met ? "done" : "not done"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
