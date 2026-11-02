import type { Metadata } from "next";
import Link from "next/link";
import { ApiActionButton } from "../../../../components/competitive-intelligence-actions";
import {
  ArchivedSnapshotForm,
  IssueResolutionAction,
  ProfileScanRetryAction,
} from "../../../../components/competitive-intelligence-recovery-actions";
import { Badge, Section } from "../../../../components/ui";
import { PageHeader } from "../../../../components/rail/primitives";
import { getCiRepository } from "../../../../lib/competitive-intelligence/repository";
import { operationHref } from "../../../../lib/competitive-intelligence/operation-navigation";

export const metadata: Metadata = { title: "Issue Center · Market dossier" };
export const dynamic = "force-dynamic";

const categories = [
  ["all", "All malfunctions"],
  ["source", "Source & access"],
  ["scan", "Scan & persistence"],
  ["analysis", "Unresolved AI"],
  ["review", "Awaiting review"],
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
            value === "review" ? counts.review :
            counts.source + counts.scan + counts.analysis;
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
        <Section title="Awaiting a user decision" description="These are proposal operations, not individual candidate counts or operational failures. Up to 200 current operations for active companies.">
          <div className="ci-issue-list">
            {reviews.length ? reviews.map((operation) => (
              <article className="ci-operational-issue review" key={operation.id}>
                <div className="badge-row"><Badge tone="info">Awaiting review</Badge><Badge tone="neutral">{operation.operationType.replaceAll("_", " ")}</Badge></div>
                <h2>{operation.companyName ?? "Market dossier review"}</h2>
                <p>{operation.message}</p>
                <Link prefetch={false} className="button primary" href={operationHref(operation)}>Review now</Link>
                <details><summary>Technical IDs</summary><code>{operation.id}</code></details>
              </article>
            )) : <div className="empty-state"><strong>No reviews are waiting</strong><p>Empty valid proposals are recorded as honest outcomes and do not become failures.</p></div>}
          </div>
        </Section>
      ) : (
        <Section
          title={query.code ? `Filtered by ${query.code}` : "Current operational issues"}
          description={`${issues.length} exact actionable ${issues.length === 1 ? "record" : "records"} in active company scope.`}
          action={query.status === "all"
            ? <Link prefetch={false} className="text-link" href={`/competitive-intelligence/issues?category=${category}`}>Open only</Link>
            : <Link prefetch={false} className="text-link" href={`/competitive-intelligence/issues?category=${category}&status=all`}>Include resolved</Link>}
        >
          <div className="ci-issue-list">
            {issues.length ? issues.map((issue) => (
              <article className="ci-operational-issue" key={issue.id}>
                <div className="ci-issue-heading">
                  <div className="badge-row">
                    <Badge tone={issue.status === "open" ? "warning" : "positive"}>{issue.status}</Badge>
                    <Badge tone="neutral">{issue.issueType.replaceAll("_", " ")}</Badge>
                    <Badge tone="danger">{issue.safeErrorCode}</Badge>
                  </div>
                  <time>{date(issue.lastSeenAt)}</time>
                </div>
                <h2>{issue.companyName ?? "Market dossier"} · {issue.stage.replaceAll("_", " ")}</h2>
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
                    : <Link prefetch={false} className="button primary" href={issue.primaryActionRoute}>{issue.primaryAction}</Link>}
                  {issue.evidenceId && issue.safeErrorCode === "RETRY_LIMIT_REACHED" ? (
                    <ApiActionButton
                      endpoint={`/api/v1/competitive-intelligence/evidence/${issue.evidenceId}/process`}
                      pendingLabel="Retrying…"
                      success="Evidence analysis retry finished."
                    >
                      Retry analysis
                    </ApiActionButton>
                  ) : null}
                  {issue.status === "open" ? (
                    <IssueResolutionAction issueId={issue.id} action="acknowledge">Acknowledge</IssueResolutionAction>
                  ) : null}
                </div>
                {issue.status === "open" && (
                  issue.safeErrorCode === "ROBOTS_BLOCKED" ||
                  issue.issueType === "source" ||
                  issue.issueType === "scan"
                ) ? <ArchivedSnapshotForm issue={issue} /> : null}
                {issue.alternativeActions.length ? (
                  <div className="ci-alternative-actions">
                    <strong>Other allowed actions</strong>
                    {issue.alternativeActions.map((action, index) => (
                      action.route
                        ? <Link prefetch={false} key={`${action.label}-${index}`} href={action.route}>{action.label}</Link>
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
            )) : <div className="empty-state"><strong>No matching current issues</strong><p>Insufficient or empty-but-valid data does not inflate malfunction counts.</p></div>}
          </div>
        </Section>
      )}
    </div>
  );
}
