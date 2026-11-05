import { RegulationCandidates } from "../../../components/rail/regulation-candidates";
import { regulationCandidates, topRelationValues } from "../../../lib/competitive-intelligence/regulation-candidates";
import type { Metadata } from "next";
import Link from "next/link";
import { CoverageGrid } from "../../../components/rail/coverage-grid";
import { CompetitorCandidates } from "../../../components/rail/onboarding/competitor-candidates";
import { OwnCompanyStep } from "../../../components/rail/onboarding/own-company-step";
import { SourceChecklistStep } from "../../../components/rail/onboarding/source-checklist-step";
import { OnboardingStepper } from "../../../components/rail/onboarding/stepper";
import { PageHeader, Pill, Unavailable } from "../../../components/rail/primitives";
import { ONBOARDING_STEPS, type OnboardingStatus } from "../../../lib/competitive-intelligence/onboarding";
import { getOnboardingService } from "../../../lib/competitive-intelligence/onboarding-server";
import { CI_ACTIVE_ORGANISATION_LIMITS } from "../../../lib/competitive-intelligence/portfolio";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { logFailure } from "../../../lib/monitoring";
import ContextPage from "../context/page";
import { providerKey } from "../../../lib/credentials/runtime";

export const metadata: Metadata = { title: "Onboarding" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function safe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    logFailure("page", `onboarding.${name}`, error);
    return null;
  }
}

export default async function OnboardingPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const service = getOnboardingService();
  const status = await safe("status", () => service.status());
  if (!status) {
    return (
      <>
        <PageHeader title="Set up your market view" description="Your company first, then its sources and competitors, then the first view of your market." />
        <Unavailable what="Onboarding (migration 0033 may not be applied yet)" />
      </>
    );
  }
  const requested = Number(Array.isArray(params.step) ? params.step[0] : params.step);
  const step = Number.isInteger(requested) && requested >= 1 && requested <= ONBOARDING_STEPS.length ? requested : status.resumeStep;
  return (
    <>
      <PageHeader
        title="Set up your market view"
        description="Your company first, then its sources and competitors, then the first view of your market. Every suggestion waits for your confirmation."
        actions={status.allMet ? <Pill tone="success">Setup complete</Pill> : <Pill tone="info">{status.checks.filter((check) => !check.optional && check.met).length} of {status.checks.filter((check) => !check.optional).length} done</Pill>}
      />
      <OnboardingStepper status={status} step={step}>
        {step === 1 ? <OwnCompanyStepPanel status={status} /> : null}
        {step === 2 ? <SourcesStepPanel status={status} /> : null}
        {step === 3 ? <CompetitorsStepPanel status={status} /> : null}
        {step === 4 ? <ValidateStepPanel status={status} /> : null}
        {step === 5 ? <ContextualizeStepPanel status={status} /> : null}
      </OnboardingStepper>
    </>
  );
}

async function OwnCompanyStepPanel({ status }: { status: OnboardingStatus }) {
  const self = status.selfCompanyId ? await safe("self", () => getCiRepository().getCompany(status.selfCompanyId!)) : null;
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">Start with your own company. It runs through the same pipeline as competitors, and its self-description is what competitor claims are contrasted against.</p>
      <OwnCompanyStep selfCompany={self ? { id: self.id, name: self.name, websiteUrl: self.websiteUrl } : null} />
    </>
  );
}

async function SourcesStepPanel({ status }: { status: OnboardingStatus }) {
  if (!status.selfCompanyId) return <NeedsOwnCompany />;
  const repository = getCiRepository();
  const [company, scans, coverage] = await Promise.all([
    safe("self_company", () => repository.getCompany(status.selfCompanyId!)),
    safe("self_scans", () => repository.listCompanyProfileScans(status.selfCompanyId!)),
    safe("coverage", () => getOnboardingService().coverage()),
  ]);
  if (!company) return <Unavailable what="Your company" />;
  const latest = scans?.[0] ?? null;
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">Which public sources exist for {company.name}? The scan validates the homepage, discovers sources and qualifies candidates. Then decide per source class. This step is done once at least one class is monitored.</p>
      <SourceChecklistStep
        company={{ id: company.id, name: company.name, scanState: company.scanState }}
        coverage={coverage?.find((item) => item.companyId === company.id) ?? null}
        scanStatus={latest?.status ?? null}
        homepageError={latest?.evidence.find((item) => item.collectionStatus === "failed" && item.canonicalUrl === company.websiteUrl)?.errorCode ?? null}
        stepHref="/onboarding?step=2"
      />
      {latest?.status === "pending_review" ? (
        <p className="mt-4 text-sm"><Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}?scan=${latest.id}`} className="text-brand-ink hover:underline">Review what the scan proposes for {company.name} →</Link></p>
      ) : null}
    </>
  );
}

async function CompetitorsStepPanel({ status }: { status: OnboardingStatus }) {
  const service = getOnboardingService();
  const [candidates, counts] = await Promise.all([
    safe("candidates", () => service.listCandidates()),
    safe("counts", () => getCiRepository().countActiveCompaniesByCategory()),
  ]);
  const searchConfigured = Boolean(providerKey("tavily") || providerKey("openai"));
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">Find the companies you compete with. Suggestions come from review-site and comparison searches and from your own site&apos;s compare pages, each with where it was seen. This step is done with at least two competitors.</p>
      <CompetitorCandidates
        candidates={(candidates ?? []).filter((candidate) => candidate.state === "suggested")}
        ignored={(candidates ?? []).filter((candidate) => candidate.state === "ignored")}
        activeCompetitors={counts?.competitor ?? 0}
        competitorLimit={CI_ACTIVE_ORGANISATION_LIMITS.competitor}
        searchConfigured={searchConfigured}
        hasSelf={Boolean(status.selfCompanyId)}
        stepHref="/onboarding?step=3"
      />
    </>
  );
}

async function ValidateStepPanel({ status }: { status: OnboardingStatus }) {
  const repository = getCiRepository();
  const [coverage, companies] = await Promise.all([
    safe("coverage", () => getOnboardingService().coverage()),
    safe("companies", () => repository.listCompanies({ category: "competitor" })),
  ]);
  const reviews = companies
    ? (await Promise.all(companies.map(async (company) => {
      const scans = await safe("scans", () => repository.listCompanyProfileScans(company.id));
      const pending = scans?.find((scan) => scan.status === "pending_review");
      return pending ? [{ company, scan: pending }] : [];
    }))).flat()
    : [];
  const check = status.checks.find((item) => item.id === "validate");
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">Each company gets the same source checklist. The grid shows coverage gaps at a glance; open a company to change its decisions. This step is done once a first scan has been reviewed ({check?.detail.toLowerCase()}).</p>
      {coverage ? <CoverageGrid coverage={coverage} /> : <Unavailable what="Coverage" />}
      {reviews.length ? (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium text-ink">Scans waiting for your review</h3>
          <ul className="space-y-1 text-sm">
            {reviews.map(({ company, scan }) => (
              <li key={scan.id}><Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}?scan=${scan.id}`} className="text-brand-ink hover:underline">{company.name}: review proposed profile and knowledge →</Link></li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-4 text-xs text-ink-muted">The same grid lives in Dataset → Sources → Coverage.</p>
    </>
  );
}

/** What the baseline says your market depends on, from accepted Signals. */
async function MarketDependencies() {
  const repository = getCiRepository();
  const [signals, regulations] = await Promise.all([
    repository.signals.listSignals({ limit: 200 }).catch(() => []),
    repository.listRegulations().catch(() => []),
  ]);
  const groups: [string, string[]][] = [
    ["Personas", topRelationValues(signals, "persona").map((item) => `${item.value} (${item.count})`)],
    ["Regions", topRelationValues(signals, "geography").map((item) => `${item.value} (${item.count})`)],
  ];
  return (
    <div className="mb-4 space-y-3 rounded-xl border border-line p-3 text-sm">
      <h2 className="font-medium text-ink">Market dependencies</h2>
      {groups.map(([label, values]) => <p key={label}><span className="text-ink-muted">{label}:</span> {values.join(", ") || "None linked yet"}</p>)}
      <RegulationCandidates candidates={regulationCandidates(signals, new Set(regulations.map((item) => item.slug)))} tracked={regulations.filter((item) => item.state === "tracked").map((item) => item.name)} />
    </div>
  );
}

function ContextualizeStepPanel({ status }: { status: OnboardingStatus }) {
  const check = status.checks.find((item) => item.id === "contextualize");
  return (
    <>
      <div className="mb-4 space-y-2 text-sm text-ink-muted">
        <p>Your first view of the market. {status.timelineAvailable
          ? "The evolution timeline shows reviewed accepted dates per organisation and regulatory market context. Trends are optional and need at least three accepted events for an organisation."
          : "The event timeline is not available in this deployment yet, so this shows the Context overview: positioning, the cross-competitor matrix and the latest evidence."}</p>
        <p>Dataset collects and prepares material. Exploration derives exact source Statements and answers cited questions. Optional AI can propose Signals and dated events, but those remain proposals until reviewed. Context presents reviewed events and understanding; accepting a Signal does not automatically create an Insight or event.</p>
        <p><Link prefetch={false} href="/dataset?tab=files" className="text-brand-ink underline">Add / review material</Link> → <Link prefetch={false} href="/exploration?tab=statements" className="text-brand-ink underline">Read Statements / ask a cited question</Link> → <Link prefetch={false} href="/competitive-intelligence/issues?category=review" className="text-brand-ink underline">Review saved proposals</Link> → <Link prefetch={false} href="/context?tab=timeline" className="text-brand-ink underline">Use accepted dates on Timeline</Link>.</p>
        <p>No dated event, Signal or generated report is required to finish setup. An empty result can be correct.</p>
        {check?.pending ? <p className="rounded-lg bg-subtle px-3 py-2 text-xs">Check pending: {check.detail}</p> : null}
      </div>
      <MarketDependencies />
      <div className="rounded-xl border border-line p-3 md:p-4">
        <ContextPage searchParams={Promise.resolve(status.timelineAvailable ? { tab: "timeline", embedded: "1" } : { embedded: "1" })} />
      </div>
    </>
  );
}

function NeedsOwnCompany() {
  return (
    <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
      Confirm your company first. <Link prefetch={false} href="/onboarding?step=1" className="text-brand-ink hover:underline">Go to step 1</Link>.
    </p>
  );
}
