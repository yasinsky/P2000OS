import type { ReactNode } from "react";
import { RailShell } from "../../components/rail/rail-shell";
import { getCiRepository } from "../../lib/competitive-intelligence/repository";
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

export default async function RailLayout({ children }: { children: ReactNode }) {
  const companies = await loadScopeCompanies();
  return (
    <>
      {/* Scoped to rail views only; legacy pages keep their system font. */}
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Roboto+Mono&display=swap" precedence="default" />
      <RailShell companies={companies ?? []} scopeAvailable={companies !== null}>{children}</RailShell>
    </>
  );
}
