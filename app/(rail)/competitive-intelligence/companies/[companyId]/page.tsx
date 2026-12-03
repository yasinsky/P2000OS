import { CompanyIdentityCard } from "../../../../../components/rail/company-identity-card";
import { MentionDismissButton } from "../../../../../components/rail/mention-dismiss-button";
import { loadMentions } from "../../../../../lib/competitive-intelligence/mentions-server";
import { workspaceDb } from "../../../../../lib/workspace/server";
import { DiscoveryCoverage } from "../../../../../components/rail/discovery-coverage";
import { loadDiscoveryCoverage } from "../../../../../lib/competitive-intelligence/discovery/coverage-server";
import { RemoveKnowledgeButton } from "../../../../../components/rail/remove-knowledge-button";
import { FeatureRelevanceSelect } from "../../../../../components/rail/feature-relevance-select";
import type { Metadata } from "next";
import { WorkingContextLink as Link } from "../../../../../components/rail/working-context-link";
import { notFound } from "next/navigation";
import {
  AddSourceForm,
  ApiActionButton,
  CompanyEditGate,
  CompanyProfileForm,
  CompanyLogoForm,
  CompanyFactDiscoveryForm,
  CompanyProfileScanAction,
  FindOfficialSourcesAction,
} from "../../../../../components/competitive-intelligence-actions";
import { CompanyProfileReviewQueue } from "../../../../../components/rail/review-queue";
import { evidenceHref } from "../../../../../lib/competitive-intelligence/evidence-link";
import { CompanyLogo } from "../../../../../components/company-logo";
import { CompanyProfileCard } from "../../../../../components/rail/company-profile-card";
import { listCompanyProducts } from "../../../../../lib/competitive-intelligence/company-products";
import { impactLabel, sourceImpact } from "../../../../../lib/competitive-intelligence/source-impact";
import { IDENTITY_CONFIRMED_NOTE, isIdentityHeld, sourceRowAction } from "../../../../../lib/competitive-intelligence/source-identity";
import { companyProfileReviewQueue, reviewCountLabel } from "../../../../../lib/competitive-intelligence/profile-review-queue";
import {
  EvidenceCard,
  InsightCard,
  formatCiDate,
} from "../../../../../components/competitive-intelligence-ui";
import { Badge, Section } from "../../../../../components/ui";
import { DataSourcesEditor } from "../../../../../components/rail/data-sources-editor";
import { RegulatorHighlights } from "../../../../../components/rail/regulator-highlights";
import { DocDiscoveryPanel } from "../../../../../components/rail/doc-discovery-panel";
import { DetailHeader, Pill, TabLinks, Unavailable } from "../../../../../components/rail/primitives";
import { CompanyDossier } from "../../../../../components/rail/company-dossier";
import { FunnelCoverageBar } from "../../../../../components/rail/funnel-coverage";
import { CompanyPartners } from "../../../../../components/rail/company-partners";
import { SourceRegisterTable } from "../../../../../components/rail/source-register-table";
import { getCiRepository } from "../../../../../lib/competitive-intelligence/repository";
import { getCompetitiveIntelligenceService } from "../../../../../lib/competitive-intelligence/service";
import { getEventService } from "../../../../../lib/competitive-intelligence/event-service-server";
import { getEventRepository } from "../../../../../lib/competitive-intelligence/events-repository";
import { CI_EVENT_TYPE_LABELS, formatEventDate, type CiEvent } from "../../../../../lib/competitive-intelligence/events";
import type { CiEventCandidateSet } from "../../../../../lib/competitive-intelligence/types";
import { ManualEventForm } from "../../../../../components/rail/timeline/manual-event-form";
import { getDossierRepository } from "../../../../../lib/competitive-intelligence/dossier-server";
import type { DossierSummary, StoredDossier } from "../../../../../lib/competitive-intelligence/dossier-repository";
import { logFailure } from "../../../../../lib/monitoring";
import { assessBriefReadiness } from "../../../../../lib/competitive-intelligence/brief-readiness";

const COMPANY_TABS = [["profile", "Profile"], ["sources", "Sources"], ["documentation", "Documentation"], ["dossier", "Dossier"]] as const;
type CompanyTab = (typeof COMPANY_TABS)[number][0];

function resolveCompanyTab(value: string | undefined): CompanyTab {
  return COMPANY_TABS.some(([id]) => id === value) ? value as CompanyTab : "profile";
}

export const metadata: Metadata = { title: "Company · Market dossier" };
export const dynamic = "force-dynamic";

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ proposal?: string; scan?: string; event?: string; signal?: string; tab?: string; version?: string }>;
}) {
  const { companyId } = await params;
  const query = await searchParams;
  const repository = getCiRepository();
  // A scan whose request died would otherwise stay "analyzing" and block every retry.
  await repository.failStaleProfileScans({ now: new Date().toISOString(), companyId }).catch(() => undefined);
  const company = await repository.getCompany(companyId);
  if (!company) notFound();
  const isRegulator = company.category === "industry_governance";
  // Products come from the site's own product section; a failure only hides the chips.
  const { products, excluded: excludedProducts } = isRegulator ? { products: [], excluded: [] } : await listCompanyProducts(repository.db, company, { withMentions: true }).catch(() => ({ products: [], excluded: [] }));
  const tab = resolveCompanyTab(query.tab);
  const [briefEvidence, briefInsights, scans, revisions, proposals, knowledgeItems] = await Promise.all([
    repository.listEvidence({ companyId, limit: 20 }),
    repository.listInsights({ companyId, limit: 12 }),
    repository.listCompanyProfileScans(companyId),
    repository.listCompanyProfileRevisions(companyId),
    repository.listProfileProposals({ companyId }),
    repository.listCompanyKnowledgeItems(companyId),
  ]);
  const evidence = briefEvidence.slice(0, 12);
  const insights = briefInsights.slice(0, 8);
  const inputReadiness = assessBriefReadiness(briefEvidence, briefInsights, new Date(), company.category);
  // Events need migration 0030; before it is applied the page renders without them.
  const [eventSets, eventHistory] = await Promise.all([
    getEventService().listEventCandidateSets(companyId).catch((error): CiEventCandidateSet[] | null => { logFailure("page", "company.event_reviews", error); return null; }),
    getEventRepository().listEventHistory(companyId).catch((error): CiEvent[] | null => { logFailure("page", "company.event_history", error); return null; }),
  ]);
  const latestScan = scans[0] ?? null;
  // Signals and stage tables arrive with migration 0031; the page degrades if they are missing.
  const [signalSets, funnel, acceptedSignals] = await Promise.all([
    repository.signals.listSignalCandidateSets(companyId).catch((error) => { logFailure("page", "company.signal_reviews", error); return null; }),
    isRegulator ? Promise.resolve(null) : repository.signals.funnelCoverage(companyId).catch(() => null),
    repository.signals.listAcceptedSignalsForReadiness(companyId).catch((error) => { logFailure("page", "company.accepted_signals", error); return null; }),
  ]);
  // Partners need migration 0055; without it the section is simply not shown.
  const partners = isRegulator ? null : await repository.entities.listPartners(companyId, ["proposed", "accepted"]).then((rows) => rows).catch((error) => { logFailure("page", "company.partners", error); return null; });
  const linkCounts = partners ? await repository.entities.linkCounts(companyId).then((counts) => Object.fromEntries(counts)).catch(() => ({})) : {};
  const reviews = companyProfileReviewQueue(scans, proposals, query, { events: eventSets ?? [], signals: signalSets ?? [] });
  const pendingSuggestions = reviews.reduce((count, review) => count + review.pendingCount, 0);
  const pendingSets = reviews.filter((review) => review.pendingCount > 0).length;
  const pendingLabel = reviewCountLabel({ sets: pendingSets, decisions: pendingSuggestions });
  const collectedCount = latestScan?.evidence.filter((item) => item.evidenceId).length ?? 0;
  const failedCount = latestScan?.evidence.filter((item) => item.collectionStatus === "failed").length ?? 0;
  const primaryEvidence = evidence.filter((item) => !item.duplicateOfId);
  const duplicateEvidence = evidence.filter((item) => item.duplicateOfId);
  const mentions = tab === "profile" ? await loadMentions(workspaceDb(), company).catch(() => null) : [];
  return (
    <div className="page-stack ci-page">
      <DetailHeader
        back={tab === "dossier" ? { href: "/context?tab=dossiers", label: "Dossiers in Context" } : { href: `/dataset?tab=companies${company.category === "industry_governance" ? "&category=industry_governance" : ""}`, label: "Companies" }}
        badges={<Pill tone={company.status === "active" ? "success" : "neutral"}>{company.status === "active" ? "Active" : "Archived"}</Pill>}
        title={company.name}
        description={company.notes || (isRegulator ? "Official updates from this regulator. Every statement stays traceable to its source." : "Evidence-backed competitor profile. Facts and interpretations remain traceable to immutable sources.")}
        actions={
          <>
            <ApiActionButton
              endpoint={`/api/v1/competitive-intelligence/companies/${company.id}`}
              body={{ status: company.status === "active" ? "archived" : "active" }}
              pendingLabel="Updating…"
              success={company.status === "active" ? "Company archived." : "Company restored."}
              className="button secondary"
              method="PATCH"
            >
              {company.status === "active" ? "Archive company" : "Restore company"}
            </ApiActionButton>
            <CompanyProfileScanAction
              companyId={company.id}
              hasScans={scans.length > 0}
              disabled={company.status === "archived"}
            />
            {company.status === "active" ? <ApiActionButton
              endpoint={`/api/v1/competitive-intelligence/companies/${company.id}/briefs`}
              pendingLabel="Generating…"
              success="Competitive brief generated."
              className="button primary"
              redirectResult={{
                key: "briefId",
                prefix: "/competitive-intelligence/briefs/",
              }}
            >
              Generate brief
            </ApiActionButton> : null}
          </>
        }
      />
      <TabLinks
        label="Company sections"
        tabs={COMPANY_TABS.map(([id, label]) => ({ href: `/competitive-intelligence/companies/${company.id}${id === "profile" ? "" : `?tab=${id}`}`, label, active: id === tab }))}
      />
      {tab === "sources" ? <SourcesTab companyId={company.id} active={company.status === "active"} category={company.category} /> : null}
      {tab === "documentation" ? <DocDiscoveryPanel companyId={company.id} defaultRoot={company.websiteUrl ?? ""} active={company.status === "active"} /> : null}
      {tab === "dossier" ? <DossierTab companyId={company.id} companyStatus={company.status} version={query.version} /> : null}
      {tab === "profile" ? (
        <>
      <div className="ci-company-identity">
        <CompanyLogo name={company.name} logoUrl={company.logoUrl} size="large" />
        <div><span>{company.category === "competitor" ? "Competitor" : "Industry governance"}</span><strong>{company.organisationType ?? "Organisation"}</strong><small>Logo: {company.logoSource ?? "initials fallback"}</small></div>
      </div>
      <div className="ci-profile-strip">
        <div><span>Website</span>{company.websiteUrl ? <a href={company.websiteUrl} target="_blank" rel="noreferrer">{new URL(company.websiteUrl).hostname} ↗</a> : <strong>Not configured</strong>}</div>
        <div><span>Latest profile scan</span><strong>{latestScan?.status.replaceAll("_", " ") ?? "Not scanned"}</strong></div>
        <div><span>Pending decisions</span>{eventSets === null || signalSets === null ? <strong>Review count unavailable</strong> : <Link prefetch={false} href="#profile-review" className="text-link">{pendingLabel} · open review queue</Link>}</div>
        <div><span>Profile revisions</span><strong>{revisions.length}</strong></div>
      </div>
      {eventSets === null || signalSets === null ? <Unavailable what="Some proposal reviews; known profile reviews remain below" /> : null}
      {reviews.length ? (
        <div id="profile-review">
          <div id="profile-scan-review" />
          <Section
            title={`Review queue · ${pendingLabel}`}
            description="Work through one set at a time: open an item, read the evidence, decide. The next open item appears by itself. When a set is fully decided, apply it; nothing is saved before that."
          >
            <CompanyProfileReviewQueue company={company} reviews={reviews} />
          </Section>
        </div>
      ) : null}
      <Section title="Readiness & next steps" description="Material, decisions and accepted understanding are separate. AI, dated events and reports are optional.">
        <ul className="space-y-2 text-sm">
          <li><Link prefetch={false} className="text-link" href={`/exploration?tab=evidence&scope=${encodeURIComponent(company.id)}`}>Material: {briefEvidence.length} recent evidence records in the briefing input window (up to 20)</Link>.</li>
          <li><Link prefetch={false} className="text-link" href="#profile-review">Review: {eventSets === null || signalSets === null ? "count unavailable; inspect known proposals" : pendingLabel}</Link>.</li>
          <li>Accepted understanding: {knowledgeItems.length} profile knowledge items; {acceptedSignals === null ? "Signal count unavailable" : `${acceptedSignals.length} accepted Signals for active companies`}; {eventHistory === null ? "event count unavailable" : `${eventHistory.filter((event) => event.state === "accepted").length} accepted events`}. <Link prefetch={false} className="text-link" href={`/exploration?tab=signals&scope=${encodeURIComponent(company.id)}`}>Inspect Signals</Link> · <Link prefetch={false} className="text-link" href={`/context?tab=timeline&scope=${encodeURIComponent(company.id)}${company.status === "archived" ? "&showArchived=1" : ""}`}>Inspect Timeline</Link></li>
          <li><strong>{company.status === "archived" ? "Archived: restore before composing new outputs." : inputReadiness.status === "ready" ? "An evidence-backed briefing can be composed now." : "Briefing prerequisites are not met yet."}</strong> This is a deterministic check over the same 20-evidence / 12-insight window used by composition, not an AI request.</li>
        </ul>
        {inputReadiness.missing.length ? <ul className="mt-2 list-disc pl-5 text-sm">{inputReadiness.missing.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          <Link prefetch={false} className="text-link" href={`/competitive-intelligence/companies/${company.id}?tab=sources#add-source`}>Add / capture current source material</Link>
          <Link prefetch={false} className="text-link" href={`/exploration?tab=evidence&scope=${encodeURIComponent(company.id)}`}>Inspect evidence / complete analysis</Link>
          <Link prefetch={false} className="text-link" href={`/context?tab=dossiers&scope=${encodeURIComponent(company.id)}#briefs`}>Inspect current outputs and saved history</Link>
        </div>
      </Section>
      <div id="names-and-domains" className="scroll-mt-24"><Section title="Names and domains" description="Other names this company is known by and other domains it owns, for example a brand before a rename. They are treated as the company's own everywhere it is matched.">
        <CompanyIdentityCard companyId={company.id} aliases={company.aliases} ownedDomains={company.ownedDomains} legalEntities={company.legalEntities} nameShared={company.nameShared === true} editable={company.status === "active"} />
        {mentions === null ? <p className="mt-4 text-sm text-ink-muted">Mentions could not be loaded.</p> : (
          <div className="mt-5" id="mentions">
            {(() => {
              const shown = mentions.filter((mention) => !mention.dismissed);
              const setAside = mentions.filter((mention) => mention.dismissed);
              const row = (mention: (typeof mentions)[number]) => (
                <li key={mention.evidenceId}>
                  <Link prefetch={false} href={`/competitive-intelligence/evidence/${mention.evidenceId}`} className="text-link">{mention.title}</Link>
                  <span className="text-ink-muted"> · {mention.companyName} · names it as “{mention.matched}”{mention.publishedAt ? ` · ${mention.publishedAt.slice(0, 10)}` : ""}</span>
                  <p className="mt-0.5 text-ink-muted">“{mention.excerpt}”</p>
                  {company.status === "active" ? <MentionDismissButton companyId={company.id} evidenceId={mention.evidenceId} dismissed={Boolean(mention.dismissed)} /> : null}
                </li>
              );
              return (
                <>
                  <h3 className="text-sm font-medium text-ink">Mentioned in other companies&apos; evidence · {shown.length}{shown.length >= 40 ? "+" : ""}</h3>
                  {shown.length ? <ul className="mt-2 grid gap-2 text-sm">{shown.map(row)}</ul> : <p className="mt-1 text-sm text-ink-muted">No other company&apos;s evidence names {company.name}{company.aliases.length ? ` or ${company.aliases.join(", ")}` : ""}.</p>}
                  {setAside.length ? (
                    <details className="mt-3 text-sm">
                      <summary className="cursor-pointer text-xs text-ink-muted">Set aside as not about this company · {setAside.length}</summary>
                      <ul className="mt-2 grid gap-2">{setAside.map(row)}</ul>
                    </details>
                  ) : null}
                </>
              );
            })()}
          </div>
        )}
      </Section></div>
      <div className="ci-two-column ci-two-column--wide">
        <Section
          title="Company profile"
          description="What we know about this company. Press the pencil to edit; manual values are versioned and never overwritten by a scan."
        >
          <CompanyProfileCard
            company={{ name: company.name, websiteUrl: company.websiteUrl, legalEntities: company.legalEntities, socialUrls: company.socialUrls, notes: company.notes }}
            products={products}
            excludedProducts={excludedProducts}
            companyId={company.id}
            editable={company.status === "active"}
            lockedMessage="Archived · read-only. Configuration and history are retained; restore the company to edit its profile."
            editor={(
              <CompanyEditGate
                companyId={company.id}
                lockedMessage="Manual edits are disabled until the running scan or analysis finishes, so it can't be overwritten mid-update."
              >
                <CompanyProfileForm company={company} regulator={isRegulator} />
                {isRegulator
                  ? <div className="mt-6 border-t border-line pt-4"><DataSourcesEditor companyId={company.id} initial={company.dataSources} /></div>
                  : <details className="mt-4 text-sm"><summary className="cursor-pointer text-ink-muted">Replace the logo manually</summary><div className="mt-3"><CompanyLogoForm company={company} /></div></details>}
              </CompanyEditGate>
            )}
          />
        </Section>
        <Section
          title="Collection & analysis status"
          description="Direct public pages first; blocked sites fall back to bounded, citation-preserving web discovery."
        >
          {latestScan ? (
            <>
            <div className="ci-scan-summary">
              <div>
                <Badge
                  tone={
                    latestScan.status === "completed"
                      ? "positive"
                      : latestScan.status === "failed" || latestScan.status === "unresolved"
                        ? "danger"
                        : "neutral"
                  }
                >
                  {latestScan.status.replaceAll("_", " ")}
                </Badge>
                <strong>{latestScan.trigger} scan · {formatCiDate(latestScan.startedAt)}</strong>
              </div>
              <p>
                {collectedCount} evidence item{collectedCount === 1 ? "" : "s"} stored
                {failedCount
                  ? collectedCount
                    ? ` · ${failedCount} later collection ${failedCount === 1 ? "step" : "steps"} failed (partial success)`
                    : ` · collection failed before any page was stored`
                  : " · no collection failures"}
              </p>
              {latestScan.providerId || latestScan.modelId ? (
                <p>AI: {latestScan.providerId ?? "provider"} / {latestScan.modelId ?? "model"} · policy {latestScan.policyVersion ?? "unknown"}</p>
              ) : null}
            </div>
              {latestScan.status === "failed" || latestScan.status === "unresolved" ? (
                <div className="mt-3 space-y-3 rounded-lg bg-warning-tint p-3 text-sm text-warning">
                  <p className="font-medium">The last scan didn&apos;t finish.</p>
                  <p>{latestScan.unresolvedReason ?? "Collection or analysis stopped early."} Nothing was lost: what was collected is kept.</p>
                  {company.status === "active" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <CompanyProfileScanAction companyId={company.id} hasScans label="Retry scan" primary />
                      <Link prefetch={false} href={isRegulator ? "#data-sources" : `/competitive-intelligence/companies/${company.id}?tab=sources`} className="text-brand-ink hover:underline">{isRegulator ? "Add or fix data sources" : "Check the website and sources"}</Link>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <div className="empty-state">
              <strong>No company-profile scan yet</strong>
              <p>Add a public website, then run the bounded initial scan.</p>
            </div>
          )}
        </Section>
      </div>
      {company.category === "industry_governance" ? (
        <Section
          title="Governance structure"
          description="Recognised relationships stay linked to their source."
        >
          <div className="ci-governance-grid">
            <div>
              <h3>Relationships · {company.relationships.length}</h3>
              {company.relationships.length ? company.relationships.map((relationship, index) => (
                <article key={`${relationship.name}-${index}`}>
                  <strong>{relationship.name}</strong>
                  <span>{relationship.relationshipType.replaceAll("_", " ")} · {relationship.verificationState.replaceAll("_", " ")}</span>
                  <a href={relationship.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a>
                </article>
              )) : <p>No sourced relationships found yet.</p>}
            </div>
          </div>
        </Section>
      ) : null}
      {isRegulator ? null : (
      <Section
        title="Discover additional facts"
        description="Search by PMM topic across official and trusted sources, then turn cited findings into reusable company knowledge."
      >
        {company.status === "active" ? (
          <CompanyFactDiscoveryForm companyId={company.id} />
        ) : (
          <div className="empty-state"><strong>Archived · read-only</strong><p>Restore the company before running targeted research.</p></div>
        )}
      </Section>
      )}
      {funnel ? (
        <Section
          title="Content targeting stage coverage"
          description="Where this company's content sits in the buyer's journey. Counts of evidence per stage; nothing is scored."
          action={company.status === "active" ? (
            <ApiActionButton
              endpoint={`/api/v1/competitive-intelligence/companies/${company.id}/signals/extract`}
              pendingLabel="Extracting…"
              success="Signal extraction finished. Candidates await review above, or see the operation for why none were found."
              className="button secondary"
            >
              Find signals in evidence
            </ApiActionButton>
          ) : undefined}
        >
          <FunnelCoverageBar coverage={funnel} />
        </Section>
      ) : null}
      {partners ? <div id="company-partners" className="scroll-mt-24"><CompanyPartners companyId={company.id} partners={partners} canEdit={company.status === "active"} linkCounts={linkCounts} /></div> : null}
      <Section
        title={`Events · ${eventHistory?.filter((event) => event.state === "accepted" && !event.supersededById).length ?? 0} on the timeline`}
        description="Dated moments for the Context timeline. Extracted events wait for review; your own entries need a note on where they come from."
        action={<Link prefetch={false} className="text-link" href={`/context?tab=timeline&scope=${company.id}`}>Open timeline →</Link>}
      >
        {eventHistory === null ? (
          <div className="empty-state"><strong>Events are not available yet</strong><p>The events table (migration 0030) has not been applied to this database.</p></div>
        ) : (
          <div className="space-y-6">
            {company.status === "active" ? (
              <div className="flex flex-wrap items-center gap-3">
                <ApiActionButton
                  endpoint={`/api/v1/competitive-intelligence/companies/${company.id}/event-extraction`}
                  pendingLabel="Reading evidence…"
                  success="Event extraction finished. Candidates, if any, are in the review queue above."
                >
                  Find events in evidence
                </ApiActionButton>
                <span className="text-xs text-ink-muted">Reads up to 12 collected evidence items. Every date must be stated in the cited text or the page&apos;s published date.</span>
              </div>
            ) : null}
            {company.status === "active" ? (
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-medium text-ink">Add an event by hand</summary>
                <div className="mt-3"><ManualEventForm companyId={company.id} regulator={isRegulator} /></div>
              </details>
            ) : <div className="empty-state"><strong>Archived · read-only</strong><p>Events are kept and show on the timeline with Show archived.</p></div>}
            <EventHistory events={eventHistory} />
          </div>
        )}
      </Section>
      {isRegulator ? (
        <RegulatorHighlights companyId={company.id} regulatorName={company.name} disabled={company.status !== "active"} />
      ) : (
      <div id="company-knowledge" className="scroll-mt-20">
      <Section
        title={`Company knowledge · ${knowledgeItems.length}`}
        description="Facts you accepted. Each one stays tied to the stored evidence it came from, so you can check it."
      >
        <div className="ci-knowledge-list">
          {knowledgeItems.length ? knowledgeItems.map((item) => (
            <article key={item.id}>
              <div className="ci-knowledge-main">
                <div className="ci-knowledge-head">
                  <Badge tone={item.confidence >= 80 ? "positive" : "neutral"}>
                    {item.topic.replaceAll("-", " ")}
                  </Badge>
                  <span>{item.confidence}% confidence · {item.sources.length} source{item.sources.length === 1 ? "" : "s"}</span>
                </div>
                <strong>{item.statement}</strong>
                {item.topic === "product" && !company.isSelf ? <FeatureRelevanceSelect itemId={item.id} relevance={item.relevance} source={item.relevanceSource} /> : null}
                {company.status === "active" ? <div className="mt-1"><RemoveKnowledgeButton itemId={item.id} /></div> : null}
              </div>
              <div className="ci-knowledge-sources">
                <small>Why we know this</small>
                {item.sources.map((source) => (
                  <div key={source.id}>
                    <blockquote>“{source.excerpt.length > 160 ? `${source.excerpt.slice(0, 160)}…` : source.excerpt}”</blockquote>
                    <span>
                      <Link prefetch={false} href={evidenceHref(source, "knowledge")}>Check the stored evidence</Link>
                      {" · "}
                      <a href={source.sourceUrl} target="_blank" rel="noreferrer">Original page ↗</a>
                    </span>
                  </div>
                ))}
              </div>
            </article>
          )) : (
            <div className="empty-state"><strong>No accepted facts yet</strong><p>Run targeted research, review the top findings, and accepted facts will appear here with their sources.</p></div>
          )}
        </div>
      </Section>
      </div>
      )}
      <Section title="Recent intelligence" action={<Link prefetch={false} className="text-link" href={`/context?scope=${company.id}`}>All insights →</Link>}>
        <div className="ci-insight-list">
          {insights.length ? insights.map((insight) => <InsightCard insight={insight} key={insight.id} />) : <div className="empty-state"><strong>No completed insights</strong><p>Statements are source excerpts; accepted Signals and Timeline events are separate reviewed objects, not automatic Insights. Read stored material without generating an Insight, or explicitly analyze an evidence record. AI failure is recorded as unresolved.</p><Link prefetch={false} className="text-link" href={`/exploration?tab=statements&scope=${company.id}`}>Read Statements / ask a cited question</Link><Link prefetch={false} className="text-link" href={`/exploration?tab=evidence&scope=${company.id}`}>Inspect evidence / choose analysis</Link></div>}
        </div>
      </Section>
      {/* Maintenance and history stay one click away so the profile, review and next action lead the page. */}
      <details className="rounded-lg border border-line bg-surface p-4">
        <summary className="cursor-pointer text-sm font-medium text-ink">
          History: evidence activity and scan revisions
          <span className="ml-2 font-normal text-ink-muted">{primaryEvidence.length} evidence · {scans.length} scans · {revisions.length} revisions</span>
        </summary>
        <div className="mt-4 space-y-6">
      <Section title="Activity timeline" description="Evidence versions are preserved rather than overwritten">
        <div className="ci-timeline">
          {primaryEvidence.length ? primaryEvidence.map((item) => (
            <div key={item.id}>
              <time>{formatCiDate(item.publishedAt ?? item.retrievedAt)}</time>
              <span />
              <div><EvidenceCard evidence={item} /></div>
            </div>
          )) : <div className="empty-state"><strong>No activity captured</strong></div>}
        </div>
        {duplicateEvidence.length ? (
          <p className="ci-timeline-duplicates-note">
            {duplicateEvidence.length} exact duplicate{duplicateEvidence.length === 1 ? "" : "s"} folded into their original evidence version, not shown separately.
          </p>
        ) : null}
      </Section>
      {scans.length || revisions.length ? (
        <Section title="Scan and review history" description="Collection, routing, suggestions, and profile revisions are retained.">
          <div className="ci-history-list">
            {scans.map((scan) => (
              <div key={scan.id}>
                <span />
                <div>
                  <strong>{scan.trigger} profile scan · {scan.status.replaceAll("_", " ")}</strong>
                  <p>
                    {formatCiDate(scan.startedAt)} · {scan.evidence.length} collection result
                    {scan.evidence.length === 1 ? "" : "s"} · {scan.suggestions.length} suggestion
                    {scan.suggestions.length === 1 ? "" : "s"}
                    {scan.reviewOutcome ? ` · ${scan.reviewOutcome.replaceAll("_", " ")}` : ""}
                  </p>
                  <code>{scan.id}{scan.taskId ? ` · task ${scan.taskId}` : ""}</code>
                </div>
              </div>
            ))}
            {revisions.map((revision) => (
              <div key={revision.id}>
                <span />
                <div>
                  <strong>{revision.source} profile revision</strong>
                  <p>{formatCiDate(revision.createdAt)}{revision.scanId ? ` · scan ${revision.scanId}` : ""}</p>
                  <code>{revision.id}</code>
                </div>
              </div>
            ))}
          </div>
        </Section>
      ) : null}
        </div>
      </details>
        </>
      ) : null}
    </div>
  );
}

function EventHistory({ events }: { events: CiEvent[] }) {
  if (!events.length) return <p className="text-sm text-ink-muted">No events yet.</p>;
  const sorted = [...events].sort((left, right) => right.eventDate.localeCompare(left.eventDate) || right.createdAt.localeCompare(left.createdAt));
  const isSet = (event: CiEvent) => event.state === "rejected" || Boolean(event.supersededById);
  const row = (event: CiEvent) => (
    <li key={event.id} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm ${isSet(event) ? "text-ink-muted" : "text-ink"}`}>
      <span className="w-24 shrink-0 font-mono text-xs">{formatEventDate(event)}</span>
      <span className="min-w-0 flex-1">{event.description}</span>
      <span className="text-xs text-ink-muted">{CI_EVENT_TYPE_LABELS[event.eventType]} · {event.origin === "manual" ? "manual" : "extracted"} · {event.supersededById ? "corrected" : event.state}{event.rejectionReason ? ` (${event.rejectionReason})` : ""}{event.citations.length ? ` · ${event.citations.length} citation${event.citations.length === 1 ? "" : "s"}` : ""}</span>
    </li>
  );
  const current = sorted.filter((event) => !isSet(event));
  const set = sorted.filter(isSet);
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">Event history</h3>
      {current.length ? <ul className="divide-y divide-line">{current.map(row)}</ul> : null}
      {set.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-ink-muted">Rejected or corrected ({set.length}) · already excluded from the timeline and analysis; kept as a record</summary>
          <ul className="divide-y divide-line">{set.map(row)}</ul>
        </details>
      ) : null}
    </div>
  );
}

async function loadRegister(companyId: string) {
  try {
    return await getDossierRepository().loadRegister({ companyId, includeArchived: true });
  } catch (error) {
    logFailure("page", "company.register", error);
    return null;
  }
}

async function SourcesTab({ companyId, active, category }: { companyId: string; active: boolean; category: "competitor" | "industry_governance" }) {
  const register = await loadRegister(companyId);
  // For held sources, say how much was already collected before the mismatch was noticed.
  const impacts = new Map<string, string>();
  if (register) {
    const db = getCiRepository().db;
    await Promise.all(register
      .filter((row) => row.kind === "source" && isIdentityHeld({ monitoringState: row.monitoringState, registerNote: row.note }))
      .map(async (row) => { try { impacts.set(row.id, impactLabel(await sourceImpact(db, row.id))); } catch (error) { logFailure("page", "company.source_impact", error); } }));
  }
  // Pages that appeared or disappeared since the previous capture, for sources captured at least twice.
  const changes = new Map<string, string>();
  if (register) {
    const service = getCompetitiveIntelligenceService();
    await Promise.all(register
      .filter((row) => row.kind === "source" && row.evidenceCount >= 2 && (row.monitoringState === "monitor" || row.monitoringState === "collect_once"))
      .slice(0, 12)
      .map(async (row) => {
        try {
          const change = await service.pageListChange(row.id);
          if (change.comparable && change.summary) changes.set(row.id, `${change.summary} Compared with ${formatCiDate(change.previous.retrievedAt)}.`);
        } catch (error) { logFailure("page", "company.page_list_change", error); }
      }));
  }
  return (
    <>
      <Section
        title="Source register"
        description="Every configured source and every source a scan discovered but does not monitor, with its grade, monitoring state, last check, the evidence it produced and why it matters."
        action={active ? <FindOfficialSourcesAction companyId={companyId} /> : undefined}
      >
        {register ? (
          <SourceRegisterTable
            rows={register}
            changes={changes}
            editable={active}
            action={(row) => row.kind !== "source"
              ? null
              : active && sourceRowAction(row) === "held"
                ? <div className="flex flex-col items-start gap-1">
                    <Badge tone="warning">Held: may be another organisation</Badge>
                    {impacts.get(row.id) ? <span className="text-xs text-ink-muted">{impacts.get(row.id)}</span> : null}
                    {impacts.has(row.id) ? <ApiActionButton endpoint={`/api/v1/competitive-intelligence/sources/${row.id}/held-material`} body={{ action: "reject" }} pendingLabel="Rejecting…" success="Unreviewed material from this source was rejected. Reviewed items were kept." className="button secondary">Reject unreviewed material from this source</ApiActionButton> : null}
                    {impacts.has(row.id) ? <ApiActionButton endpoint={`/api/v1/competitive-intelligence/sources/${row.id}/held-material`} body={{ action: "restore" }} pendingLabel="Restoring…" success="Material rejected from this source is waiting for review again." className="button secondary">Undo</ApiActionButton> : null}
                    <ApiActionButton endpoint={`/api/v1/competitive-intelligence/sources/${row.id}/register`} method="PATCH" body={{ monitoringState: "monitor", registerNote: IDENTITY_CONFIRMED_NOTE }} pendingLabel="Saving…" success="Source confirmed; capture resumes.">This is the right organisation</ApiActionButton>
                  </div>
                : active
                ? <ApiActionButton endpoint={`/api/v1/competitive-intelligence/sources/${row.id}/scan`} pendingLabel="Capturing…" success="Source check completed.">Capture now</ApiActionButton>
                : <Badge tone="neutral">Suspended</Badge>}
          />
        ) : <Unavailable what="The source register" />}
      </Section>
      {active && category === "competitor" ? <ContentDiscoverySection companyId={companyId} /> : null}
      <div id="add-source" className="scroll-mt-24"><Section title="Add source for capture">
        {active
          ? <AddSourceForm companyId={companyId} category={category} />
          : <div className="empty-state"><strong>Archived · read-only</strong><p>Restore the company before adding a source.</p></div>}
      </Section></div>
    </>
  );
}

async function ContentDiscoverySection({ companyId }: { companyId: string }) {
  let coverage: Awaited<ReturnType<typeof loadDiscoveryCoverage>> = null;
  try { coverage = await loadDiscoveryCoverage({ companyIds: [companyId] }); } catch (error) { logFailure("page", "company.content_discovery", error); }
  if (!coverage || !coverage.rows.length) return null;
  return (
    <div id="content-discovery" className="scroll-mt-24">
      <Section title="Content discovery" description="Release notes and downloadable content for this company: found by search, confirmed by you, checked again on a schedule.">
        <DiscoveryCoverage heading="Content discovery" rows={coverage.rows} covered={coverage.covered} total={coverage.total} />
        <p className="mt-3 text-sm"><Link prefetch={false} href={`/competitive-intelligence/discovery?company=${encodeURIComponent(companyId)}`} className="text-brand-ink underline">Open this company&apos;s workstreams</Link></p>
      </Section>
    </div>
  );
}

async function DossierTab({ companyId, companyStatus, version }: { companyId: string; companyStatus: "active" | "archived"; version: string | undefined }) {
  let loaded: { versions: DossierSummary[]; dossier: StoredDossier | null } | null = null;
  try {
    const repository = getDossierRepository();
    const versions = await repository.listDossiers(companyId);
    const requested = Number(version);
    const target = Number.isInteger(requested) && versions.some((item) => item.version === requested) ? requested : versions[0]?.version;
    loaded = { versions, dossier: target ? await repository.getDossier(companyId, target) : null };
  } catch (error) {
    logFailure("page", "company.dossier", error);
  }
  if (!loaded) return <Unavailable what="The company dossier" />;
  const register = await loadRegister(companyId);
  return <CompanyDossier companyId={companyId} companyStatus={companyStatus} dossier={loaded.dossier} versions={loaded.versions} register={register ?? []} />;
}
