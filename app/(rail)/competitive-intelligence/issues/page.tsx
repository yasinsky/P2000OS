import type { Metadata } from "next";
import Link from "next/link";
import { WorkingContextLink } from "../../../../components/rail/working-context-link";
import { ApiActionButton } from "../../../../components/competitive-intelligence-actions";
import {
  ArchivedSnapshotForm,
  IssueResolutionAction,
  ProfileScanRetryAction,
} from "../../../../components/competitive-intelligence-recovery-actions";
import { Badge, Section } from "../../../../components/ui";
import { PageHeader } from "../../../../components/rail/primitives";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";
import { openCapturedEmailCount, pendingRegulationNameCount } from "../../../../lib/competitive-intelligence/pending-counts";
import { listImportableEmails } from "../../../../lib/dataset-files-import";
import { countWithUnit, pendingDecisionGroups } from "../../../../lib/competitive-intelligence/pending-decisions";
import { explainProblem } from "../../../../lib/problem-hints";
import { getDiscoveryRepository } from "../../../../lib/competitive-intelligence/discovery/server";
import { operationHref } from "../../../../lib/competitive-intelligence/operation-navigation";

export const metadata: Metadata = { title: "Issue Center · Market dossier" };
export const dynamic = "force-dynamic";

const categories = [
  ["all", "All malfunctions"],
  ["source", "Source & access"],
  ["scan", "Scan & persistence"],
  ["analysis", "Unresolved AI"],
  ["slack", "Slack intake"],
  ["review", "Proposed sets"],
] as const;

function date(value: string) {
  return new Date(value).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function CompetitiveIntelligenceIssuesPage({
  searchParams,
}: {
  searchParams: Promise<{
    category?: string;
    code?: string;
    evidence?: string;
    status?: string;
  }>;
}) {
  const query = await searchParams;
  const category = categories.some(([value]) => value === query.category)
    ? query.category ?? "all"
    : "all";
  const repository = getCiRepository();
  const [counts, rawIssues, activeOperations] = await Promise.all([
    repository.getIssueCounts(),
    category === "review"
      ? Promise.resolve([])
      : repository.listOperationalIssues({
          category: category === "all" ? undefined : category,
          includeResolved: query.status === "all",
        }),
    repository.listOperations({ active: true, limit: 200 }),
  ]);
  const issues = rawIssues.filter((issue) => (
    (!query.code || issue.safeErrorCode === query.code) &&
    (!query.evidence || issue.evidenceId === query.evidence)
  ));
  const reviews = activeOperations.filter((operation) => operation.state === "awaiting_review");
  const partnerCounts = category === "review" ? await repository.entities.proposedPartnerCounts().catch(() => null) : null;
  const [regulationNames, capturedEmails, discovery] = category === "review"
    ? await Promise.all([
        pendingRegulationNameCount(repository).catch(() => null),
        listImportableEmails().then(openCapturedEmailCount).catch(() => null),
        getDiscoveryRepository().waitingByCompany().catch(() => null),
      ])
    : [undefined, undefined, undefined];
  const decisionGroups = pendingDecisionGroups({
    reviewSets: reviews.map((operation) => ({ companyId: operation.companyId ?? null, companyName: operation.companyName ?? null, href: operationHref(operation) })),
    partners: partnerCounts,
    regulationNames,
    capturedEmails,
    discovery,
  });
  // One row per company: every waiting set of a company opens the same review queue.
  const reviewGroups = [...reviews.reduce((groups, operation) => {
    const key = operation.companyId ?? operation.id;
    groups.set(key, [...(groups.get(key) ?? []), operation]);
    return groups;
  }, new Map<string, typeof reviews>()).values()];

  return (
    <div className="page-stack ci-page">
      <PageHeader
        title="Issue Center"
        description="Current distinct malfunctions and external blocks are separate from user decisions. Historical occurrences remain immutable."
      />
      <nav className="ci-issue-filters" aria-label="Issue categories">
        {categories.map(([value, label]) => {
          const count =
            value === "source" ? counts.source :
            value === "scan" ? counts.scan :
            value === "analysis" ? counts.analysis :
            value === "slack" ? counts.slack :
            value === "review" ? reviews.length :
            counts.source + counts.scan + counts.analysis + counts.slack;
          return (
            <Link prefetch={false}
              key={value}
              href={`/competitive-intelligence/issues?category=${value}`}
              className={category === value ? "active" : ""}
            >
              <span>{label}</span><strong>{count}</strong>
            </Link>
          );
        })}
      </nav>
      {category === "review" ? (
        <Section title="Everything waiting for a decision" description="Each kind has its own unit, so the numbers are not added together. Kinds marked not counted here open the place where those decisions are made.">
          <ul id="pending-decisions" className="space-y-3 text-sm">
            {decisionGroups.map((group) => (
              <li key={group.kind} id={group.kind === "partners" ? "pending-partners" : group.kind === "discovery" ? "discovery" : undefined}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{group.label} · {group.count === null ? "unavailable" : group.count === undefined ? "not counted here" : countWithUnit(group.count, group.unit)}</span>
                  <WorkingContextLink className="text-link" href={group.href}>{group.count ? "Open" : "Open place"}</WorkingContextLink>
                </div>
                {group.kind !== "company_review" && group.items.length ? <ul className="mt-1 list-disc pl-5 text-ink-muted">{group.items.map((item) => <li key={item.href}><WorkingContextLink className="text-link" href={item.href}>{item.label}</WorkingContextLink> · {item.count} {group.unit}</li>)}</ul> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {category === "review" ? (
        <div id="review-sets" className="scroll-mt-4">
        <Section title="Proposed sets, waiting for your decision" description={`${reviews.length} proposed set${reviews.length === 1 ? "" : "s"} across ${reviewGroups.length} compan${reviewGroups.length === 1 ? "y" : "ies"}. A set is one extraction run with suggestions to accept, edit or reject; open a company to work through its sets.`}>
          <div className="ci-issue-list">
            {reviewGroups.length ? reviewGroups.map((group) => {
              const first = group[0]!;
              const kinds = [...new Set(group.map((operation) => operation.operationType.replaceAll("_", " ")))];
              return (
                <article className="ci-operational-issue review ci-review-group-row" key={first.companyId ?? first.id}>
                  <div>
                    <h2>{first.companyName ?? "Market dossier review"}</h2>
                    <p>{group.length} set{group.length === 1 ? "" : "s"} waiting · {kinds.join(", ")}</p>
                    <details>
                      <summary>What each set contains</summary>
                      <ul>{group.map((operation) => <li key={operation.id}>{operation.message} <code>{operation.id}</code></li>)}</ul>
                    </details>
                  </div>
                  <WorkingContextLink className="button secondary" href={operationHref(first)}>Open review queue</WorkingContextLink>
                </article>
              );
            }) : <div className="empty-state"><strong>No reviews are waiting</strong><p>Empty valid proposals are recorded as honest outcomes and do not become failures.</p></div>}
          </div>
        </Section>
        </div>
      ) : (
        <Section
          title={query.code ? `Filtered by ${query.code}` : "Current operational issues"}
          description={`${issues.length} exact actionable ${issues.length === 1 ? "record" : "records"} in active company scope.`}
          action={query.status === "all"
            ? <Link prefetch={false} className="text-link" href={`/competitive-intelligence/issues?category=${category}`}>Open only</Link>
            : <Link prefetch={false} className="text-link" href={`/competitive-intelligence/issues?category=${category}&status=all`}>Include resolved</Link>}
        >
          <div className="ci-issue-list">
            {issues.length ? issues.map((issue) => {
              const hint = explainProblem({ code: issue.safeErrorCode, message: issue.failedWork });
              const retryAnalysis = issue.issueType === "analysis" && Boolean(issue.evidenceId);
              return (
              <article className="ci-operational-issue" key={issue.id}>
                <div className="ci-issue-heading">
                  <div className="badge-row">
                    <Badge tone={issue.status === "open" ? "warning" : "positive"}>{issue.status}</Badge>
                    <Badge tone="neutral">{issue.issueType.replaceAll("_", " ")}</Badge>
                    <Badge tone="danger">{issue.safeErrorCode}</Badge>
                  </div>
                  <time>{date(issue.lastSeenAt)}</time>
                </div>
                <h2>{issue.companyName ?? (issue.issueType === "slack" ? "Slack" : "Market dossier")} · {issue.stage.replaceAll("_", " ")}</h2>
                {hint ? (
                  <div className="ci-issue-cause">
                    <strong>What went wrong and what to do</strong>
                    <p>{hint.message}</p>
                    {hint.fix ? <WorkingContextLink className="text-link" href={hint.fix.href}>{hint.fix.label} →</WorkingContextLink> : null}
                  </div>
                ) : null}
                <div className="ci-preserved-grid">
                  <div><strong>Preserved and safe</strong><p>{issue.preservedWork}</p></div>
                  <div><strong>Did not complete</strong><p>{issue.failedWork}</p></div>
                </div>
                <dl className="detail-list ci-detail-single">
                  <div><dt>Occurrence count</dt><dd>{issue.occurrenceCount}</dd></div>
                  <div><dt>Last attempt</dt><dd>{date(issue.lastSeenAt)}</dd></div>
                  <div><dt>Retry safety</dt><dd>{issue.retryability}</dd></div>
                </dl>
                <div className="ci-issue-actions">
                  {issue.issueType === "profile_extraction" &&
                  issue.companyId &&
                  issue.scanId
                    ? <ProfileScanRetryAction issue={issue} />
                    : retryAnalysis ? (
                      <ApiActionButton
                        endpoint={`/api/v1/competitive-intelligence/evidence/${issue.evidenceId}/process`}
                        pendingLabel="Analyzing… (up to a minute)"
                        success="Evidence analysis retry finished."
                        className="button primary"
                        stoppable
                      >
                        Retry analysis
                      </ApiActionButton>
                    ) : <WorkingContextLink className="button primary" href={issue.primaryActionRoute}>{issue.primaryAction}</WorkingContextLink>}
                  {retryAnalysis ? <WorkingContextLink className="button secondary" href={`/competitive-intelligence/evidence/${issue.evidenceId}`}>Open the evidence</WorkingContextLink> : null}
                  {issue.status === "open" ? (
                    <IssueResolutionAction issueId={issue.id} action="acknowledge">Acknowledge</IssueResolutionAction>
                  ) : null}
                </div>
                {issue.status === "open" && !issue.events.some((event) => event.safeDetails.automatic_routes_tried) && (
                  issue.safeErrorCode === "ROBOTS_BLOCKED" ||
                  issue.issueType === "source" ||
                  issue.issueType === "scan"
                ) ? <ArchivedSnapshotForm issue={issue} /> : null}
                {issue.alternativeActions.length ? (
                  <div className="ci-alternative-actions">
                    <strong>Other allowed actions</strong>
                    {issue.alternativeActions.map((action, index) => (
                      action.route
                        ? <WorkingContextLink key={`${action.label}-${index}`} href={action.route}>{action.label}</WorkingContextLink>
                        : action.action
                          ? <IssueResolutionAction key={`${action.label}-${index}`} issueId={issue.id} action={action.action}>{action.label}</IssueResolutionAction>
                          : null
                    ))}
                  </div>
                ) : null}
                {issue.resolutions.length ? (
                  <details><summary>Resolution history</summary>
                    <ul>{issue.resolutions.map((resolution) => <li key={resolution.id}>{date(resolution.createdAt)} · {resolution.chosenAction.replaceAll("_", " ")} · {resolution.outcome}</li>)}</ul>
                  </details>
                ) : null}
                <details>
                  <summary>Technical IDs and occurrences</summary>
                  <code>issue {issue.id}{issue.lastOperationId ? ` · operation ${issue.lastOperationId}` : ""}</code>
                  <ul>{issue.events.map((event) => <li key={event.id}>{date(event.occurredAt)} · {event.safeErrorCode}{event.canonicalUrl ? ` · ${event.canonicalUrl}` : ""}</li>)}</ul>
                </details>
              </article>
              );
            }) : <div className="empty-state"><strong>No matching current issues</strong><p>Insufficient or empty-but-valid data does not inflate malfunction counts.</p></div>}
          </div>
        </Section>
      )}
    </div>
  );
}
