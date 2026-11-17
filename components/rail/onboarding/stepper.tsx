import Link from "next/link";
import type { ReactNode } from "react";
import { ONBOARDING_STEPS, type OnboardingStatus } from "../../../lib/competitive-intelligence/onboarding";
import { buttonClass } from "../primitives";

/** Shown beside the Next button: what can wait until after setup. */
const STEP_FOOTNOTES: Partial<Record<(typeof ONBOARDING_STEPS)[number]["id"], string>> = {
  sources: "You can add more sources later on your company page.",
  competitors: "Scans keep running in the background. You can add more competitors later in Dataset → Companies.",
  validate: "Coverage can be reviewed again any time in Dataset → Sources.",
};

export function onboardingHref(step: number) {
  return `/onboarding?step=${step}`;
}

/**
 * The five onboarding steps. Each step's check is recomputed from stored records, so
 * the stepper resumes at the first unmet step and never duplicates finished work.
 */
export function OnboardingStepper({ status, step, children }: { status: OnboardingStatus; step: number; children: ReactNode }) {
  const current = ONBOARDING_STEPS[step - 1];
  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label="Onboarding steps">
        <ol className="space-y-1">
          {ONBOARDING_STEPS.map((item, index) => {
            const check = status.checks[index];
            const active = index + 1 === step;
            return (
              <li key={item.id}>
                <Link prefetch={false}
                  href={onboardingHref(index + 1)}
                  aria-current={active ? "step" : undefined}
                  className={`flex items-start gap-3 rounded-lg px-3 py-2 text-sm ${active ? "bg-brand-tint text-brand-ink" : "text-ink hover:bg-subtle"}`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium ${check.met ? "bg-success text-white" : active ? "bg-brand text-on-brand" : "bg-subtle text-ink-muted"}`}
                  >
                    {check.met ? "✓" : index + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-xs text-ink-muted">{check.met ? "Done" : check.pending ? "Pending" : check.detail}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 px-3 text-xs text-ink-muted">
          {status.allMet ? "Setup is complete." : `Resumes at step ${status.resumeStep}: ${ONBOARDING_STEPS[status.resumeStep - 1].label.toLowerCase()}.`}
        </p>
      </nav>
      <section aria-labelledby="onboarding-step-title" className="onboarding-step min-w-0 rounded-xl bg-surface p-4 shadow-sm ring-1 ring-line md:p-6">
        <p className="text-xs text-ink-muted">Step {step} of {ONBOARDING_STEPS.length}</p>
        <h2 id="onboarding-step-title" className="mb-4 text-lg font-medium text-ink">{current.label}</h2>
        <div className="onboarding-step-body">{children}</div>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm">
          {step > 1 ? <Link prefetch={false} href={onboardingHref(step - 1)} className="text-brand-ink hover:underline">← Back to {ONBOARDING_STEPS[step - 2].label.toLowerCase()}</Link> : <span />}
          <div className="flex flex-wrap items-center gap-3">
            {STEP_FOOTNOTES[current.id] ? <span className="max-w-sm text-xs text-ink-muted">{STEP_FOOTNOTES[current.id]}</span> : null}
            {step < ONBOARDING_STEPS.length
              ? <Link prefetch={false} href={onboardingHref(step + 1)} className={buttonClass(status.checks[step - 1].met ? "filled" : "outlined", "onboarding-next")}>Next: {ONBOARDING_STEPS[step].label} →</Link>
              : <Link prefetch={false} href="/onboarding?step=5&done=1#next-steps" className={buttonClass(status.allMet ? "filled" : "outlined", "onboarding-next")}>Finish setup →</Link>}
          </div>
        </div>
      </section>
    </div>
  );
}
