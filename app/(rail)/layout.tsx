import type { ReactNode } from "react";
import { OnboardingReturnBar } from "../../components/rail/onboarding/return-bar";
import { RailShell } from "../../components/rail/rail-shell";
import { ONBOARDING_STEPS } from "../../lib/competitive-intelligence/onboarding";
import { getOnboardingRepository, getOnboardingService } from "../../lib/competitive-intelligence/onboarding-server";
import { getCiRepository } from "../../lib/competitive-intelligence/repository";
import { FocusHashTarget } from "../../components/rail/focus-hash-target";
import { logFailure } from "../../lib/monitoring";
import type { ScopeCompany } from "../../lib/scope";

// Keep the page usable on failure without treating unavailable filters as empty.
async function loadScopeCompanies(): Promise<ScopeCompany[] | null> {
  try {
    const companies = await getCiRepository().listCompanies({ includeArchived: true });
    // The scope bar is for the companies being compared; regulators have their own view.
    return companies
      .filter((company) => company.category === "competitor")
      .map((company) => ({ id: company.id, name: company.name, self: company.isSelf, status: company.status, category: company.category }));
  } catch (error) {
    logFailure("page", "rail_shell.companies", error);
    return null;
  }
}

/** Only while setup has been started and is not finished; a failure simply hides the bar. */
async function loadSetupProgress() {
  try {
    // One cheap read once setup is finished; the full check only runs while it is in progress.
    const state = await getOnboardingRepository().getOnboardingState();
    if (state?.completedAt) return null;
    const status = await getOnboardingService().status();
    if (status.completedAt || status.allMet || !status.selfCompanyId) return null;
    const required = status.checks.filter((check) => !check.optional);
    return { step: status.resumeStep, label: ONBOARDING_STEPS[status.resumeStep - 1].label, done: required.filter((check) => check.met).length, total: required.length };
  } catch {
    return null;
  }
}

export default async function RailLayout({ children }: { children: ReactNode }) {
  const [companies, setup] = await Promise.all([loadScopeCompanies(), loadSetupProgress()]);
  return (
    <>
      {/* Scoped to rail views only; legacy pages keep their system font. */}
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Roboto+Mono&display=swap" precedence="default" />
      <RailShell companies={companies ?? []} scopeAvailable={companies !== null}>
        {setup ? <OnboardingReturnBar {...setup} /> : null}
        <FocusHashTarget />
        {children}
      </RailShell>
    </>
  );
}
