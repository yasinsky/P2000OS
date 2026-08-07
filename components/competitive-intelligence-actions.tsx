"use client";

import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useState,
  useTransition,
} from "react";
import type {
  CiCompany,
  CiCompanyKnowledgeCandidate,
  CiCompanyProfileScan,
} from "../lib/competitive-intelligence/types";
import { CI_REJECTION_REASONS, CI_TAXONOMY } from "../lib/competitive-intelligence/types";

type ActionResult = {
  error?: string;
  code?: string;
  operationId?: string;
  status?: string;
  [key: string]: unknown;
};

function actionFailureMessage(
  result: ActionResult,
  fallback = "The action could not be completed.",
) {
  const failureCode =
    result.code ??
    (typeof result.failureCode === "string" ? result.failureCode : undefined);
  const reason =
    result.error ??
    (typeof result.unresolvedReason === "string"
      ? result.unresolvedReason
      : fallback);
  const context = [
    failureCode,
    result.operationId ? `operation ${result.operationId}` : null,
  ].filter(Boolean).join(" · ");
  return `${reason}${context ? ` (${context})` : ""}`;
}

function useApiAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "error">("success");

  async function act(
    endpoint: string,
    body: Record<string, unknown> = {},
    options: { method?: string; success?: string; redirect?: (result: ActionResult) => string | null } = {},
  ) {
    setMessage(null);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, {
          method: options.method ?? "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json() as ActionResult;
        if (!response.ok) {
          throw new Error(actionFailureMessage(result));
        }
        const failedResults = Array.isArray(result.results)
          ? result.results.filter((item) => (
              item &&
              typeof item === "object" &&
              "status" in item &&
              (item.status === "failed" || item.status === "unresolved")
            ))
          : [];
        if (failedResults.length) {
          throw new Error(
            `${failedResults.length} queued action${failedResults.length === 1 ? "" : "s"} failed. Open the Issue Center for details.`,
          );
        }
        if (result.status === "failed" || result.status === "unresolved") {
          throw new Error(actionFailureMessage(
            result,
            `The operation finished as ${result.status}. Open the scan status for details.`,
          ));
        }
        setTone("success");
        setMessage(options.success ?? "Saved.");
        const redirect = options.redirect?.(result);
        if (redirect) router.push(redirect);
        router.refresh();
      } catch (error) {
        setTone("error");
        setMessage(error instanceof Error ? error.message : "The action could not be completed.");
      } finally {
        window.dispatchEvent(new Event("ci-operations-refresh"));
      }
    });
  }

  return { act, pending, message, tone, setMessage };
}

function StatusMessage({ message, tone }: { message: string | null; tone: "success" | "error" }) {
  return message ? (
    <p className={`ci-form-message ci-form-message--${tone}`} role="status">
      {message}
    </p>
  ) : null;
}

export function CreateCompanyForm() {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const scan = submitter?.name === "intent" && submitter.value === "scan";
    void act(
      "/api/v1/competitive-intelligence/companies",
      { ...Object.fromEntries(form.entries()), scan },
      {
        success: scan ? "Company added and initial scan started." : "Company added.",
        redirect: (result) => {
          const company = result.company as { id?: string } | undefined;
          return company?.id
            ? `/competitive-intelligence/companies/${company.id}`
            : null;
        },
      },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Official company name</span>
          <input name="name" required maxLength={160} placeholder="Acme, Inc." />
        </label>
        <label>
          <span>Website</span>
          <input name="websiteUrl" type="url" placeholder="https://example.com" />
        </label>
      </div>
      <label>
        <span>Known legal entities</span>
        <input name="legalEntities" placeholder="One per line or comma-separated" />
      </label>
      <label>
        <span>Product URLs</span>
        <textarea name="productUrls" rows={2} placeholder="One public URL per line" />
      </label>
      <label>
        <span>Social account URLs</span>
        <textarea name="socialUrls" rows={2} placeholder="One public URL per line" />
      </label>
      <label>
        <span>Context</span>
        <textarea name="notes" rows={3} maxLength={4000} placeholder="What matters about this competitor?" />
      </label>
      <div className="ci-form-footer">
        <button
          type="submit"
          name="intent"
          className="button primary"
          value="scan"
          disabled={pending}
        >
          {pending ? "Adding & scanning…" : "Add & scan"}
        </button>
        <button
          type="submit"
          name="intent"
          className="button secondary"
          value="without-scan"
          disabled={pending}
        >
          Add without scan
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

// Locks manual edits to a single company while its own scan/analysis operation is
// running, without blocking navigation or interaction with any other company or page.
export function CompanyEditGate({
  companyId,
  lockedMessage,
  children,
}: {
  companyId: string;
  lockedMessage: string;
  children: ReactNode;
}) {
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const response = await fetch(
          `/api/v1/competitive-intelligence/operations?state=active&companyId=${companyId}`,
          { cache: "no-store" },
        );
        if (response.ok) {
          const result = await response.json() as { operations?: unknown[] };
          if (!cancelled) setLocked(Boolean(result.operations?.length));
        }
      } catch {
        // Leave the current lock state unchanged on a transient poll failure.
      }
      if (!cancelled) timer = setTimeout(poll, locked ? 4_000 : 15_000);
    }

    function refresh() {
      if (timer) clearTimeout(timer);
      void poll();
    }
    void poll();
    window.addEventListener("ci-operations-refresh", refresh);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("ci-operations-refresh", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  if (locked) {
    return (
      <div className="empty-state">
        <strong>A task is running for this company</strong>
        <p>{lockedMessage} Other companies and pages remain fully available.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export function CompanyProfileForm({ company }: { company: CiCompany }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/companies/${company.id}`,
      {
        ...Object.fromEntries(form.entries()),
        expectedUpdatedAt: company.updatedAt,
      },
      {
        method: "PATCH",
        success: "Company profile updated. Existing scan suggestions were not applied.",
      },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Official company name</span>
          <input name="name" required maxLength={160} defaultValue={company.name} />
        </label>
        <label>
          <span>Website</span>
          <input name="websiteUrl" type="url" defaultValue={company.websiteUrl ?? ""} />
        </label>
      </div>
      <label>
        <span>Known legal entities</span>
        <textarea name="legalEntities" rows={2} defaultValue={company.legalEntities.join("\n")} />
      </label>
      <label>
        <span>Product URLs</span>
        <textarea name="productUrls" rows={3} defaultValue={company.productUrls.join("\n")} />
      </label>
      <label>
        <span>Social account URLs</span>
        <textarea name="socialUrls" rows={3} defaultValue={company.socialUrls.join("\n")} />
      </label>
      <label>
        <span>Context</span>
        <textarea name="notes" rows={4} maxLength={4000} defaultValue={company.notes ?? ""} />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function CompanyProfileScanAction({
  companyId,
  hasScans,
  disabled = false,
}: {
  companyId: string;
  hasScans: boolean;
  disabled?: boolean;
}) {
  const { act, pending, message, tone } = useApiAction();
  const trigger = hasScans ? "manual" : "initial";
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className="button secondary"
        disabled={pending || disabled}
        onClick={() => void act(
          `/api/v1/competitive-intelligence/companies/${companyId}/profile-scans`,
          { trigger },
          {
            success: hasScans
              ? "Company scan refreshed."
              : "Initial company scan completed.",
          },
        )}
      >
        {pending
          ? "Collecting & analyzing…"
          : hasScans
            ? "Refresh company scan"
            : "Run initial scan"}
      </button>
      <StatusMessage message={message} tone={tone} />
    </div>
  );
}

export function CompanyFactDiscoveryForm({
  companyId,
  disabled = false,
}: {
  companyId: string;
  disabled?: boolean;
}) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const topics = form.getAll("topics").map(String);
    const query = String(form.get("query") ?? "").trim();
    if (query) topics.push(query);
    void act(
      `/api/v1/competitive-intelligence/companies/${companyId}/profile-scans`,
      { trigger: "manual", topics },
      { success: "Targeted research completed. New facts are ready for review." },
    );
  }
  return (
    <form className="ci-form ci-fact-discovery" onSubmit={submit}>
      <div className="ci-topic-options" aria-label="Suggested research topics">
        {[
          ["pricing and packaging", "Pricing"],
          ["product line and flagship products", "Products"],
          ["partnerships and alliances", "Partnerships"],
          ["customer segments and positioning", "Positioning"],
          ["funding, acquisitions, and leadership", "Company moves"],
        ].map(([value, label]) => (
          <label key={value}>
            <input type="checkbox" name="topics" value={value} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <label>
        <span>What else should we find?</span>
        <input
          name="query"
          maxLength={80}
          placeholder="e.g. enterprise security certifications"
        />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending || disabled}>
          {pending ? "Researching sources…" : "Discover facts"}
        </button>
        <span className="ci-form-help">
          Cited pages are stored as evidence. Nothing enters the knowledge layer before review.
        </span>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function ScanUnscannedCompanies({
  companies,
  scannedCompanyIds,
}: {
  companies: CiCompany[];
  scannedCompanyIds: string[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "error">("success");
  const scanned = new Set(scannedCompanyIds);
  const eligible = companies.filter(
    (company) =>
      company.status === "active" &&
      Boolean(company.websiteUrl) &&
      !scanned.has(company.id),
  );
  async function run() {
    setPending(true);
    setTone("success");
    const failures: string[] = [];
    for (let index = 0; index < eligible.length; index += 1) {
      const company = eligible[index];
      setProgress(`Scanning ${index + 1}/${eligible.length}: ${company.name}`);
      try {
        const response = await fetch(
          `/api/v1/competitive-intelligence/companies/${company.id}/profile-scans`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ trigger: "bulk" }),
          },
        );
        const result = await response.json() as ActionResult;
        if (
          !response.ok ||
          result.status === "failed" ||
          result.status === "unresolved"
        ) {
          failures.push(
            `${company.name}: ${actionFailureMessage(result, `scan ${result.status ?? "failed"}`)}`,
          );
        }
      } catch (error) {
        failures.push(
          `${company.name}: ${
            error instanceof Error ? error.message : "network request failed"
          }`,
        );
      }
    }
    setPending(false);
    setTone(failures.length ? "error" : "success");
    setProgress(
      failures.length
        ? `Finished ${eligible.length} sequential scans; ${failures.length} need attention. ${failures.slice(0, 3).join(" | ")}`
        : `Finished ${eligible.length} sequential company scan${eligible.length === 1 ? "" : "s"}.`,
    );
    router.refresh();
  }
  return (
    <div className="ci-command-strip">
      <div>
        <strong>Scan unscanned companies</strong>
        <span>
          {eligible.length
            ? `${eligible.length} active company profile${eligible.length === 1 ? "" : "s"} eligible`
            : "No active, unscanned company with a configured website"}
        </span>
      </div>
      <button
        type="button"
        className="button primary"
        disabled={pending || eligible.length === 0}
        onClick={run}
      >
        {pending ? "Scanning sequentially…" : "Scan unscanned companies"}
      </button>
      <StatusMessage message={progress} tone={tone} />
    </div>
  );
}

function displayProfileValue(value: unknown) {
  return Array.isArray(value) ? value.join("\n") : String(value ?? "");
}

const mergeModeEligibleFields = new Set([
  "legalEntities",
  "productUrls",
  "socialUrls",
  "notes",
]);

function RejectionReasonSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="ci-reject-reason">
      <span>Why reject?</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} required>
        <option value="" disabled>Select a reason</option>
        {CI_REJECTION_REASONS.map(([slug, label]) => (
          <option key={slug} value={slug}>{label}</option>
        ))}
      </select>
    </label>
  );
}

export function CompanyProfileReview({
  company,
  scan,
}: {
  company: CiCompany;
  scan: CiCompanyProfileScan;
}) {
  const { act, pending, message, tone } = useApiAction();
  const suggestions = scan.suggestions.filter((item) => item.status === "pending");
  const knowledgeCandidates = (scan.knowledgeCandidates ?? []).filter(
    (item) => item.status === "pending",
  );
  const [decisions, setDecisions] = useState<Record<string, "accept" | "edit" | "reject">>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [mergeModes, setMergeModes] = useState<Record<string, "add" | "overwrite">>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [knowledgeDecisions, setKnowledgeDecisions] = useState<
    Record<string, "accept" | "edit" | "reject">
  >({});
  const [knowledgeEdits, setKnowledgeEdits] = useState<Record<string, string>>({});
  const [knowledgeReasons, setKnowledgeReasons] = useState<Record<string, string>>({});
  if (!suggestions.length && !knowledgeCandidates.length) return null;
  const current = company as unknown as Record<string, unknown>;
  const complete =
    suggestions.every((item) => (
      decisions[item.id] === "reject" ? Boolean(reasons[item.id]) : Boolean(decisions[item.id])
    )) &&
    knowledgeCandidates.every((item) => (
      knowledgeDecisions[item.id] === "reject"
        ? Boolean(knowledgeReasons[item.id])
        : Boolean(knowledgeDecisions[item.id])
    ));
  function submit() {
    void act(
      `/api/v1/competitive-intelligence/companies/${company.id}/profile-scans/${scan.id}/review`,
      {
        decisions: suggestions.map((item) => ({
          suggestionId: item.id,
          decision: decisions[item.id],
          editedValue:
            decisions[item.id] === "edit"
              ? edits[item.id] ?? displayProfileValue(item.suggestedValue)
              : undefined,
          mergeMode:
            decisions[item.id] !== "reject" && mergeModeEligibleFields.has(item.fieldName)
              ? mergeModes[item.id] ?? "add"
              : undefined,
          reasonCode: decisions[item.id] === "reject" ? reasons[item.id] : undefined,
        })),
        knowledgeDecisions: knowledgeCandidates.map((item) => ({
          candidateId: item.id,
          decision: knowledgeDecisions[item.id],
          editedValue:
            knowledgeDecisions[item.id] === "edit"
              ? knowledgeEdits[item.id] ?? item.statement
              : undefined,
          reasonCode: knowledgeDecisions[item.id] === "reject" ? knowledgeReasons[item.id] : undefined,
        })),
      },
      { success: "Selected profile changes applied and review history preserved." },
    );
  }
  return (
    <div className="ci-review-list">
      {knowledgeCandidates.length ? (
        <div className="ci-review-toolbar">
          <div>
            <strong>Top facts</strong>
            <span>{knowledgeCandidates.length} ranked by confidence</span>
          </div>
          <button
            type="button"
            className="button secondary"
            disabled={pending}
            onClick={() => setKnowledgeDecisions((state) => ({
              ...state,
              ...Object.fromEntries(
                knowledgeCandidates
                  .filter((item) => item.confidence >= 80)
                  .map((item) => [item.id, "accept"]),
              ),
            }))}
          >
            Accept recommended (80%+)
          </button>
        </div>
      ) : null}
      {knowledgeCandidates.map((candidate: CiCompanyKnowledgeCandidate) => (
        <article key={candidate.id} className="ci-review-card ci-fact-card">
          <div className="ci-review-heading">
            <div>
              <span>{candidate.topic.replaceAll("-", " ")} · knowledge fact</span>
              <strong>{candidate.confidence}% confidence</strong>
            </div>
            <p>{candidate.rationale}</p>
          </div>
          <div className="ci-fact-statement">
            {knowledgeDecisions[candidate.id] === "edit" ? (
              <textarea
                value={knowledgeEdits[candidate.id] ?? candidate.statement}
                onChange={(event) => setKnowledgeEdits((state) => ({
                  ...state,
                  [candidate.id]: event.target.value,
                }))}
              />
            ) : <strong>{candidate.statement}</strong>}
          </div>
          <div className="ci-review-evidence">
            {candidate.evidenceReferences.map((reference, index) => (
              <div key={`${reference.evidenceId}-${index}`}>
                <blockquote>“{reference.excerpt}”</blockquote>
                <p>{reference.claim}</p>
                <span>
                  <a href={`/competitive-intelligence/evidence/${reference.evidenceId}`}>Stored evidence</a>
                  {" · "}
                  <a href={reference.sourceUrl} target="_blank" rel="noreferrer">Original source ↗</a>
                </span>
              </div>
            ))}
          </div>
          <div className="ci-feedback-choice">
            {(["accept", "edit", "reject"] as const).map((decision) => (
              <button
                type="button"
                key={decision}
                className={knowledgeDecisions[candidate.id] === decision ? "active" : ""}
                onClick={() => setKnowledgeDecisions((state) => ({
                  ...state,
                  [candidate.id]: decision,
                }))}
              >
                {decision[0].toUpperCase() + decision.slice(1)}
              </button>
            ))}
          </div>
          {knowledgeDecisions[candidate.id] === "reject" ? (
            <RejectionReasonSelect
              value={knowledgeReasons[candidate.id] ?? ""}
              onChange={(value) => setKnowledgeReasons((state) => ({ ...state, [candidate.id]: value }))}
            />
          ) : null}
        </article>
      ))}
      {suggestions.map((suggestion) => (
        <article key={suggestion.id} className="ci-review-card">
          <div className="ci-review-heading">
            <div>
              <span>{suggestion.operation} · {suggestion.fieldName === "notes" ? "Context" : suggestion.fieldName}</span>
              <strong>{suggestion.confidence}% confidence</strong>
            </div>
            <p>{suggestion.rationale}</p>
          </div>
          <div className="ci-review-comparison">
            <div>
              <span>Current</span>
              <pre>{displayProfileValue(current[suggestion.fieldName]) || "Not set"}</pre>
            </div>
            <div>
              <span>Proposed</span>
              {decisions[suggestion.id] === "edit" ? (
                <textarea
                  value={edits[suggestion.id] ?? displayProfileValue(suggestion.suggestedValue)}
                  onChange={(event) => setEdits((state) => ({
                    ...state,
                    [suggestion.id]: event.target.value,
                  }))}
                />
              ) : (
                <pre>{displayProfileValue(suggestion.suggestedValue)}</pre>
              )}
            </div>
          </div>
          <div className="ci-review-evidence">
            {suggestion.evidenceReferences.map((reference, index) => (
              <div key={`${reference.evidenceId}-${index}`}>
                <blockquote>“{reference.excerpt}”</blockquote>
                <p>{reference.claim}</p>
                <span>
                  <a href={`/competitive-intelligence/evidence/${reference.evidenceId}`}>Evidence</a>
                  {" · "}
                  <a href={reference.sourceUrl} target="_blank" rel="noreferrer">Source ↗</a>
                </span>
              </div>
            ))}
          </div>
          <div className="ci-feedback-choice">
            {(["accept", "edit", "reject"] as const).map((decision) => (
              <button
                type="button"
                key={decision}
                className={decisions[suggestion.id] === decision ? "active" : ""}
                onClick={() => setDecisions((state) => ({
                  ...state,
                  [suggestion.id]: decision,
                }))}
              >
                {decision[0].toUpperCase() + decision.slice(1)}
              </button>
            ))}
          </div>
          {decisions[suggestion.id] === "reject" ? (
            <RejectionReasonSelect
              value={reasons[suggestion.id] ?? ""}
              onChange={(value) => setReasons((state) => ({ ...state, [suggestion.id]: value }))}
            />
          ) : null}
          {(decisions[suggestion.id] === "accept" || decisions[suggestion.id] === "edit") &&
            mergeModeEligibleFields.has(suggestion.fieldName) ? (
            <div className="ci-merge-mode-choice">
              <span>{suggestion.fieldName === "notes" ? "Add to Context, or replace it?" : "Add to the list, or replace it?"}</span>
              {(["add", "overwrite"] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  className={(mergeModes[suggestion.id] ?? "add") === mode ? "active" : ""}
                  onClick={() => setMergeModes((state) => ({ ...state, [suggestion.id]: mode }))}
                >
                  {mode === "add" ? "Add" : "Overwrite"}
                </button>
              ))}
            </div>
          ) : null}
        </article>
      ))}
      <div className="ci-form-footer">
        <button
          type="button"
          className="button primary"
          disabled={pending || !complete}
          onClick={submit}
        >
          {pending ? "Applying…" : "Apply selected changes"}
        </button>
        {!complete ? <span className="ci-form-help">Review every suggestion first.</span> : null}
        <StatusMessage message={message} tone={tone} />
      </div>
    </div>
  );
}

export function AddSourceForm({ companyId }: { companyId: string }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/sources",
      { companyId, ...Object.fromEntries(form.entries()) },
      { success: "Source added. Use Capture now to collect it." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Source label</span>
          <input name="label" maxLength={160} placeholder="Product newsroom" />
        </label>
        <label>
          <span>Source type</span>
          <select name="sourceType" defaultValue="website">
            <option value="website">Website</option>
            <option value="blog">Blog</option>
            <option value="newsroom">Newsroom</option>
            <option value="release-notes">Release notes</option>
            <option value="documentation">Documentation</option>
          </select>
        </label>
      </div>
      <label>
        <span>Public HTTP(S) URL</span>
        <input name="url" type="url" required placeholder="https://example.com/news" />
      </label>
      <label>
        <span>Check cadence</span>
        <select name="cadenceHours" defaultValue="168">
          <option value="24">Daily</option>
          <option value="72">Every 3 days</option>
          <option value="168">Weekly</option>
          <option value="720">Monthly</option>
        </select>
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Adding…" : "Add source"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function AddEvidenceForm({ companies }: { companies: CiCompany[] }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/evidence",
      Object.fromEntries(form.entries()),
      {
        success: "Immutable evidence captured.",
        redirect: (result) =>
          typeof result.evidenceId === "string"
            ? `/competitive-intelligence/evidence/${result.evidenceId}`
            : null,
      },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-field-grid">
        <label>
          <span>Company</span>
          <select name="companyId" required defaultValue="">
            <option value="" disabled>Select company</option>
            {companies.map((company) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Publication date</span>
          <input name="publishedAt" type="date" />
        </label>
      </div>
      <label>
        <span>Evidence title</span>
        <input name="title" required maxLength={300} placeholder="Announcement or document title" />
      </label>
      <div className="ci-field-grid">
        <label>
          <span>Original public URL</span>
          <input name="originalUrl" type="url" placeholder="https://example.com/source" />
        </label>
        <label>
          <span>Author</span>
          <input name="author" maxLength={200} />
        </label>
      </div>
      <label>
        <span>Original text</span>
        <textarea name="content" required rows={10} placeholder="Paste the unmodified public text here." />
      </label>
      <p className="ci-form-help">
        The original is stored append-only. Cleaning and classification create derived records without changing it.
      </p>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending || companies.length === 0}>
          {pending ? "Capturing…" : "Capture evidence"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function ApiActionButton({
  endpoint,
  body,
  children,
  pendingLabel = "Working…",
  success = "Done.",
  className = "button secondary",
  redirectResult,
  method,
}: {
  endpoint: string;
  body?: Record<string, unknown>;
  children: ReactNode;
  pendingLabel?: string;
  success?: string;
  className?: string;
  redirectResult?: {
    key: string;
    prefix: string;
  };
  method?: string;
}) {
  const { act, pending, message, tone } = useApiAction();
  const redirect = redirectResult
    ? (result: ActionResult) => {
        const value = result[redirectResult.key];
        return typeof value === "string" ? `${redirectResult.prefix}${value}` : null;
      }
    : undefined;
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => void act(endpoint, body, { success, redirect, method })}
      >
        {pending ? pendingLabel : children}
      </button>
      <StatusMessage message={message} tone={tone} />
    </div>
  );
}

export function ClassificationForm({
  evidenceId,
  selectedLabels,
}: {
  evidenceId: string;
  selectedLabels: string[];
}) {
  const { act, pending, message, tone } = useApiAction();
  const selected = new Set(selectedLabels);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/evidence/${evidenceId}/classifications`,
      { slugs: form.getAll("slugs") },
      { success: "Classification correction saved." },
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-taxonomy-grid">
        {CI_TAXONOMY.map(([slug, label]) => (
          <label className="ci-check" key={slug}>
            <input
              type="checkbox"
              name="slugs"
              value={slug}
              defaultChecked={selected.has(label)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div className="ci-form-footer">
        <button type="submit" className="button secondary" disabled={pending}>
          {pending ? "Saving…" : "Save correction"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function InsightFeedbackForm({ insightId }: { insightId: string }) {
  const { act, pending, message, tone } = useApiAction();
  const [helpful, setHelpful] = useState<boolean | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (helpful == null) return;
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/insights/${insightId}/feedback`,
      { helpful, comment: form.get("comment") },
      { success: "Feedback saved and shared with the reasoning router when available." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <fieldset>
        <legend>Was this insight useful?</legend>
        <div className="ci-feedback-choice">
          <button
            type="button"
            className={helpful === true ? "active" : ""}
            onClick={() => setHelpful(true)}
          >
            Helpful
          </button>
          <button
            type="button"
            className={helpful === false ? "active" : ""}
            onClick={() => setHelpful(false)}
          >
            Not helpful
          </button>
        </div>
      </fieldset>
      <label>
        <span>Context or correction</span>
        <textarea name="comment" rows={3} maxLength={1000} />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending || helpful == null}>
          {pending ? "Saving…" : "Save feedback"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function AnnotationForm({
  entityType,
  entityId,
}: {
  entityType: "evidence" | "insight";
  entityId: string;
}) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      "/api/v1/competitive-intelligence/annotations",
      { entityType, entityId, body: form.get("body") },
      { success: "Annotation added." },
    );
  }
  return (
    <form className="ci-form ci-form--compact" onSubmit={submit}>
      <label>
        <span>Add context without changing the source</span>
        <textarea name="body" required rows={3} maxLength={2000} />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button secondary" disabled={pending}>
          {pending ? "Adding…" : "Add annotation"}
        </button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function CopyBriefButton({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button secondary"
      onClick={async () => {
        await navigator.clipboard.writeText(markdown);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2_000);
      }}
    >
      {copied ? "Copied" : "Copy Markdown"}
    </button>
  );
}
