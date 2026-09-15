"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import type {
  CiCompany,
  CiCompanyFieldSuggestion,
  CiOperationalIssue,
  CiProfileProposalRun,
} from "../lib/competitive-intelligence/types";
import type { AiActionCostAdvice } from "../lib/ai-routing/quota-advisor";
import { AiActionCostHint, NoAiCostHint } from "./ai-quota-advisor";
import { CI_REJECTION_REASONS } from "../lib/competitive-intelligence/types";

async function post(endpoint: string, body: Record<string, unknown>) {
  window.dispatchEvent(new Event("ci-operations-refresh"));
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json() as { error?: string; [key: string]: unknown };
  window.dispatchEvent(new Event("ci-operations-refresh"));
  if (!response.ok) throw new Error(result.error ?? "The action could not be completed.");
  return result;
}

function valueText(value: unknown) {
  return Array.isArray(value) ? value.join("\n") : String(value ?? "");
}

export function IssueResolutionAction({
  issueId,
  action,
  children,
}: {
  issueId: string;
  action: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className="button secondary"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setMessage("");
          try {
            await post(
              `/api/v1/competitive-intelligence/issues/${issueId}/resolution`,
              { action },
            );
            setMessage("Resolution recorded.");
            router.refresh();
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Resolution failed.");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Recording…" : children}
      </button>
      {message ? <span role="status">{message}</span> : null}
    </div>
  );
}

export function ProfileScanRetryAction({
  issue,
}: {
  issue: CiOperationalIssue;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  if (!issue.companyId || !issue.scanId) return null;
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className="button primary"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setMessage("");
          try {
            const result = await post(
              `/api/v1/competitive-intelligence/companies/${issue.companyId}/profile-scans/${issue.scanId}/retry`,
              {},
            );
            if (result.status === "unresolved" || result.status === "failed") {
              throw new Error(
                typeof result.error === "string"
                  ? result.error
                  : "The analysis retry remains unresolved. Attempt diagnostics were preserved.",
              );
            }
            setMessage(
              result.status === "pending_review"
                ? "Analysis completed. Profile suggestions are ready for review."
                : "Analysis completed from preserved evidence.",
            );
            router.push(`/competitive-intelligence/companies/${issue.companyId}`);
            router.refresh();
          } catch (error) {
            setMessage(
              error instanceof Error
                ? error.message
                : "The analysis retry could not be completed.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Retrying analysis…" : "Retry analysis"}
      </button>
      {message ? <span role="status">{message}</span> : null}
    </div>
  );
}

export function ArchivedSnapshotForm({ issue }: { issue: CiOperationalIssue }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const originalUrl = issue.events.find((event) => event.canonicalUrl)?.canonicalUrl ?? "";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await post("/api/v1/competitive-intelligence/archive-snapshots", {
        issueId: issue.id,
        companyId: issue.companyId,
        originalTargetUrl: form.get("originalTargetUrl"),
        snapshotUrl: form.get("snapshotUrl"),
        snapshotAt: form.get("snapshotAt"),
      });
      setMessage("Snapshot stored as immutable evidence. Archived claims remain snapshot-dated.");
      if (typeof result.evidenceId === "string") {
        router.push(`/competitive-intelligence/evidence/${result.evidenceId}`);
      } else {
        router.refresh();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Snapshot collection failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="ci-recovery-details">
      <summary>Use archived snapshot</summary>
      <form className="ci-form ci-form--compact" onSubmit={submit}>
        <p className="ci-stale-warning">Manual recovery only. PMM OS does not search archives automatically, and snapshot claims may be stale.</p>
        <label>
          <span>Original target URL</span>
          <input name="originalTargetUrl" type="url" required defaultValue={originalUrl} />
        </label>
        <label>
          <span>Public snapshot URL</span>
          <input name="snapshotUrl" type="url" required placeholder="https://public-archive.example/snapshot/…" />
        </label>
        <label>
          <span>Snapshot date, if known</span>
          <input name="snapshotAt" type="datetime-local" />
        </label>
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Validating and collecting…" : "Use selected snapshot"}
        </button>
        {message ? <p role="status">{message}</p> : null}
      </form>
    </details>
  );
}

export function EvidenceProfileProposalForm({
  evidenceId,
  annotations,
  costAdvice,
}: {
  evidenceId: string;
  annotations: Array<{ id: string; body: string }>;
  costAdvice: AiActionCostAdvice | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await post(
        `/api/v1/competitive-intelligence/evidence/${evidenceId}/profile-proposals`,
        {
          annotationId: form.get("annotationId") || null,
          context: form.get("context"),
        },
      );
      const count = Number(result.suggestionCount ?? 0);
      setMessage(
        count
          ? `${count} evidence-backed suggestion${count === 1 ? "" : "s"} ready for review.`
          : "Proposal completed honestly with no supported profile changes.",
      );
      if (typeof result.proposalId === "string" && typeof result.companyId === "string") {
        router.push(
          `/competitive-intelligence/companies/${result.companyId}?proposal=${result.proposalId}#profile-review`,
        );
      } else {
        router.refresh();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Proposal failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <p className="ci-form-help">This explicit action starts AI work. Context guides attention but is never treated as proof, and nothing is applied without review.</p>
      {annotations.length ? (
        <label>
          <span>Optional existing annotation</span>
          <select name="annotationId" defaultValue="">
            <option value="">No annotation</option>
            {annotations.map((annotation) => (
              <option key={annotation.id} value={annotation.id}>
                {annotation.body.slice(0, 100)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        <span>Optional proposal context</span>
        <textarea name="context" rows={3} maxLength={2000} />
      </label>
      <button type="submit" className="button primary" disabled={pending}>
        {pending ? "Proposing…" : "Propose profile update"}
      </button>
      <AiActionCostHint advice={costAdvice} />
      {message ? <p role="status">{message}</p> : null}
    </form>
  );
}

export function EvidenceProfileProposalReview({
  company,
  proposal,
}: {
  company: CiCompany;
  proposal: CiProfileProposalRun;
}) {
  const router = useRouter();
  const suggestions = proposal.suggestions.filter((item) => item.status === "pending");
  const [decisions, setDecisions] = useState<Record<string, "accept" | "edit" | "reject">>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  if (!suggestions.length) return null;
  const complete = suggestions.every((suggestion) => (
    decisions[suggestion.id] === "reject" ? Boolean(reasons[suggestion.id]) : Boolean(decisions[suggestion.id])
  ));
  const current = company as unknown as Record<string, unknown>;

  async function submit() {
    setPending(true);
    setMessage("");
    try {
      await post(
        `/api/v1/competitive-intelligence/companies/${company.id}/profile-proposals/${proposal.id}/review`,
        {
          decisions: suggestions.map((suggestion) => ({
            suggestionId: suggestion.id,
            decision: decisions[suggestion.id],
            editedValue:
              decisions[suggestion.id] === "edit"
                ? edits[suggestion.id] ?? valueText(suggestion.suggestedValue)
                : undefined,
            reasonCode: decisions[suggestion.id] === "reject" ? reasons[suggestion.id] : undefined,
          })),
        },
      );
      setMessage("Complete review applied atomically and linked back to immutable evidence.");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="ci-review-list">
      {suggestions.map((suggestion: CiCompanyFieldSuggestion) => (
        <article className="ci-review-card" key={suggestion.id}>
          <div className="ci-review-heading">
            <div><span>{suggestion.operation} · {suggestion.fieldName}</span><strong>{suggestion.confidence}% confidence</strong></div>
            <p>{suggestion.rationale}</p>
          </div>
          <div className="ci-review-comparison">
            <div><span>Current</span><pre>{valueText(current[suggestion.fieldName]) || "Not set"}</pre></div>
            <div>
              <span>Proposed</span>
              {decisions[suggestion.id] === "edit"
                ? <textarea value={edits[suggestion.id] ?? valueText(suggestion.suggestedValue)} onChange={(event) => setEdits((state) => ({ ...state, [suggestion.id]: event.target.value }))} />
                : <pre>{valueText(suggestion.suggestedValue)}</pre>}
            </div>
          </div>
          <div className="ci-review-evidence">
            {suggestion.evidenceReferences.map((reference) => (
              <div key={`${suggestion.id}-${reference.excerpt}`}>
                <blockquote>“{reference.excerpt}”</blockquote>
                <p>{reference.claim}</p>
                <span><a href={`/competitive-intelligence/evidence/${reference.evidenceId}`}>Evidence</a>{" · "}<a href={reference.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a></span>
              </div>
            ))}
          </div>
          <div className="ci-feedback-choice">
            {(["accept", "edit", "reject"] as const).map((decision) => (
              <button type="button" key={decision} className={decisions[suggestion.id] === decision ? "active" : ""} onClick={() => setDecisions((state) => ({ ...state, [suggestion.id]: decision }))}>
                {decision}
              </button>
            ))}
          </div>
          {decisions[suggestion.id] === "reject" ? (
            <label className="ci-reject-reason">
              <span>Why reject?</span>
              <select
                value={reasons[suggestion.id] ?? ""}
                onChange={(event) => setReasons((state) => ({ ...state, [suggestion.id]: event.target.value }))}
                required
              >
                <option value="" disabled>Select a reason</option>
                {CI_REJECTION_REASONS.map(([slug, label]) => (
                  <option key={slug} value={slug}>{label}</option>
                ))}
              </select>
            </label>
          ) : null}
        </article>
      ))}
      <div className="ci-form-footer">
        <button type="button" className="button primary" disabled={!complete || pending} onClick={submit}>
          {pending ? "Applying review…" : "Apply complete review"}
        </button>
        <NoAiCostHint>Review apply · no AI cost</NoAiCostHint>
        {message ? <p role="status">{message}</p> : null}
      </div>
    </div>
  );
}
