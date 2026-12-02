import type { Metadata } from "next";
import Link from "next/link";
import { WorkingContextLink } from "../../../components/rail/working-context-link";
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
import { FirstTimeline } from "../../../components/rail/onboarding/first-timeline";
import { RegulatedMarket } from "../../../components/rail/onboarding/regulated-market";
import type { CiEvent } from "../../../lib/competitive-intelligence/events";
import { getEventRepository } from "../../../lib/competitive-intelligence/events-repository";
import { classifyDiscoverySource } from "../../../lib/competitive-intelligence/profile-scan";
import type { CiSourceClass } from "../../../lib/competitive-intelligence/types";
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
        {step === 5 ? <ContextualizeStepPanel status={status} done={(Array.isArray(params.done) ? params.done[0] : params.done) === "1"} /> : null}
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
      <p className="mb-4 text-sm text-ink-muted">Which public sources exist for {company.name}? The scan reads the homepage, recognises the site&apos;s sections (products, news, release notes, blog) and also checks the usual addresses for a site in its language, so the list below arrives pre-filled. Then decide per source class. This step is done once at least one class is monitored.</p>
      <SourceChecklistStep
        company={{ id: company.id, name: company.name, scanState: company.scanState, websiteUrl: company.websiteUrl }}
        coverage={coverage?.find((item) => item.companyId === company.id) ?? null}
        scanStatus={latest?.status ?? null}
        homepageError={latest?.evidence.find((item) => item.collectionStatus === "failed" && item.canonicalUrl === company.websiteUrl)?.errorCode ?? null}
        stepHref="/onboarding?step=2"
      />
      <p className="mt-4 text-sm text-ink-muted">No release notes found for a company? <WorkingContextLink href={`/competitive-intelligence/discovery?company=${encodeURIComponent(company.id)}`} className="text-brand-ink hover:underline">Search for them and confirm the right page →</WorkingContextLink></p>
      {latest?.status === "pending_review" ? (
        <p className="mt-4 text-sm"><Link prefetch={false} href={`/competitive-intelligence/companies/${company.id}?scan=${latest.id}`} className="text-brand-ink hover:underline">Review what the scan proposes for {company.name} →</Link></p>
      ) : null}
    </>
  );
}

async function CompetitorsStepPanel({ status }: { status: OnboardingStatus }) {
  const service = getOnboardingService();
  const [candidates, counts, direction] = await Promise.all([
    safe("candidates", () => service.listCandidates()),
    safe("counts", () => getCiRepository().countActiveCompaniesByCategory()),
    safe("direction", () => service.discoveryDirection()),
  ]);
  const searchConfigured = Boolean(providerKey("tavily") || providerKey("openai"));
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">Find the companies you compete with. Suggestions are ranked by how directly they compete with what your website says you do, each with where it was seen. Tick the right ones and add them together. This step is done with at least two competitors.</p>
      <CompetitorCandidates
        candidates={(candidates ?? []).filter((candidate) => candidate.state === "suggested")}
        ignored={(candidates ?? []).filter((candidate) => candidate.state === "ignored")}
        direction={direction}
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

const STRONG_CONFIDENCE = 80;
const FIRST_TIMELINE_LIMIT = 10;
/** Dated, structured sources first: they carry the most reliable events. */
const SOURCE_PRIORITY: Partial<Record<CiSourceClass, number>> = { release_notes: 5, newsroom: 4, press_release_service: 4, blog: 3, product_pages: 2, event_website: 2 };

function eventSourceClass(event: CiEvent): CiSourceClass | null {
  const url = event.citations.find((citation) => citation.sourceUrl)?.sourceUrl ?? event.sourceUrl;
  if (!url) return null;
  try {
    return classifyDiscoverySource(url).sourceClass;
  } catch {
    return null;
  }
}

async function ContextualizeStepPanel({ status, done }: { status: OnboardingStatus; done: boolean }) {
  const repository = getCiRepository();
  const [companies, direction] = await Promise.all([
    safe("companies", () => repository.listCompanies()),
    safe("direction", () => getOnboardingService().discoveryDirection()),
  ]);
  const active = (companies ?? []).filter((company) => company.status === "active");
  const regulators = active.filter((company) => company.category === "industry_governance");
  const events = status.timelineAvailable && active.length
    ? await safe("events", () => getEventRepository().listEvents({ companyIds: active.map((company) => company.id), states: ["accepted", "proposed"] }))
    : null;
  const current = (events ?? []).filter((event) => !event.supersededById).map((event) => ({ event, sourceClass: eventSourceClass(event) }));
  const strong = current
    .filter(({ event }) => event.state === "accepted" || (event.confidence ?? 0) >= STRONG_CONFIDENCE)
    .sort((left, right) =>
      (SOURCE_PRIORITY[right.sourceClass ?? "corporate_website"] ?? 0) - (SOURCE_PRIORITY[left.sourceClass ?? "corporate_website"] ?? 0)
      || (right.event.confidence ?? 100) - (left.event.confidence ?? 100)
      || right.event.eventDate.localeCompare(left.event.eventDate));
  const shown = strong.slice(0, FIRST_TIMELINE_LIMIT).sort((left, right) => right.event.eventDate.localeCompare(left.event.eventDate));
  const queue = current
    .filter(({ event }) => event.state === "proposed")
    .sort((left, right) => (right.event.confidence ?? 0) - (left.event.confidence ?? 0) || right.event.eventDate.localeCompare(left.event.eventDate))
    .slice(0, 40);
  const scanning = active.filter((company) => company.scanState === "scanning" || company.scanState === "unscanned");
  return (
    <>
      <p className="mb-4 text-sm text-ink-muted">This is what your market view will look like. The timeline below is built from what the first scans found; review the candidates to make it yours. No event is required to finish setup.</p>
      {scanning.length ? (
        <p role="status" className="mb-4 rounded-lg bg-subtle px-3 py-2 text-xs text-ink-muted">
          Still collecting: {scanning.map((company) => company.name).join(", ")}. Their events appear here when the scans finish; reload to see them.
        </p>
      ) : null}
      {status.timelineAvailable
        ? <FirstTimeline shown={shown} strongTotal={strong.length} queue={queue} hasRegulators={regulators.length > 0} />
        : <Unavailable what="The event timeline (migration 0030 is not applied in this deployment)" />}
      <div className="mt-6">
        <RegulatedMarket
          regulated={direction?.regulated ?? null}
          regulators={regulators.map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl, scanState: company.scanState }))}
          slotsLeft={Math.max(0, CI_ACTIVE_ORGANISATION_LIMITS.industry_governance - regulators.length)}
        />
      </div>
      <NextSteps status={status} selfCompanyId={status.selfCompanyId} pendingEvents={queue.length} regulators={regulators.length} highlighted={done} />
    </>
  );
}

/** Where to go once the baseline exists. Shown on the last step and emphasised after Finish setup. */
function NextSteps({ status, selfCompanyId, pendingEvents, regulators, highlighted }: {
  status: OnboardingStatus; selfCompanyId: string | null; pendingEvents: number; regulators: number; highlighted: boolean;
}) {
  const steps: Array<{ title: string; detail: string; href: string }> = [
    { title: "Review sources", detail: "Check what each company's scan found and decide what to keep collecting.", href: "/dataset?tab=sources" },
    ...(pendingEvents ? [{ title: `Review ${pendingEvents} event candidate${pendingEvents === 1 ? "" : "s"}`, detail: "Accepted events form the real timeline.", href: "/competitive-intelligence/issues?category=review" }] : []),
    { title: "Create personas", detail: "Describe who you sell to, so evidence is read from their point of view.", href: "/dataset?tab=personas" },
    { title: "Validate regulations", detail: regulators ? "Confirm which rules and standards apply to your market." : "Add the organisations that govern your market, if any.", href: "/dataset?tab=regulators" },
    { title: "Approve sources for regulatory updates", detail: "Choose which official sources may be checked in the background.", href: "/dataset?tab=regulators" },
    ...(selfCompanyId ? [{ title: "Complete your company page", detail: "Add more sources, products and legal entities for your own company.", href: `/competitive-intelligence/companies/${selfCompanyId}` }] : []),
  ];
  return (
    <section id="next-steps" aria-labelledby="next-steps-title" className={`mt-6 scroll-mt-24 rounded-xl p-3 md:p-4 ${highlighted ? "bg-brand-tint/60 ring-1 ring-line-strong" : "border border-line"}`}>
      <h3 id="next-steps-title" className="text-sm font-medium text-ink">{highlighted ? status.allMet ? "Setup complete. What to do next" : "What to do next" : "After setup"}</h3>
      {highlighted && !status.allMet ? (
        <p className="mt-1 text-xs text-ink-muted">
          Setup is not complete yet: {status.checks.filter((check) => !check.optional && !check.met).map((check) => check.label.toLowerCase()).join("; ")}.{" "}
          <Link prefetch={false} href={`/onboarding?step=${status.resumeStep}`} className="text-brand-ink hover:underline">Go to step {status.resumeStep}</Link>. You can still continue with the steps below.
        </p>
      ) : null}
      <ol className="mt-3 grid gap-2 sm:grid-cols-2">
        {steps.map((step, index) => (
          <li key={step.title}>
            <Link prefetch={false} href={step.href} className="flex h-full items-start gap-3 rounded-lg bg-surface px-3 py-2 ring-1 ring-line hover:ring-line-strong">
              <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-subtle text-[11px] font-medium text-ink-muted">{index + 1}</span>
              <span className="min-w-0"><span className="block text-sm font-medium text-ink">{step.title} →</span><span className="block text-xs text-ink-muted">{step.detail}</span></span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

function NeedsOwnCompany() {
  return (
    <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-muted">
      Confirm your company first. <Link prefetch={false} href="/onboarding?step=1" className="text-brand-ink hover:underline">Go to step 1</Link>.
    </p>
  );
}
