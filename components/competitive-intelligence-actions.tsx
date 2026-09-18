"use client";

import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import type {
  CiCompany,
  CiCompanyKnowledgeCandidate,
  CiOrganisationCategory,
} from "../lib/competitive-intelligence/types";
import type { CiRecognitionCandidate, CiRecognitionResult } from "../lib/competitive-intelligence/recognition";
import { CI_REJECTION_REASONS, CI_TAXONOMY } from "../lib/competitive-intelligence/types";
import type { CiProfileReviewGroup } from "../lib/competitive-intelligence/profile-review-queue";
import { CompanyLogo } from "./company-logo";
import type { AiActionCostAdvice } from "../lib/ai-routing/quota-advisor";
import { AiActionCostHint, NoAiCostHint } from "./ai-quota-advisor";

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
    options: {
      method?: string;
      success?: string;
      redirect?: (result: ActionResult) => string | null;
      onFailure?: (result: ActionResult) => boolean;
    } = {},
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
          if (options.onFailure?.(result)) {
            setTone("error");
            setMessage(actionFailureMessage(result));
            return;
          }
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

export function CreateCompanyForm({
  defaultCategory = "competitor",
  onCancel,
}: {
  defaultCategory?: CiOrganisationCategory;
  onCancel?: () => void;
}) {
  const { act, pending, message, tone } = useApiAction();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<CiOrganisationCategory>(defaultCategory);
  const [recognition, setRecognition] = useState<CiRecognitionResult | null>(null);
  const [candidate, setCandidate] = useState<CiRecognitionCandidate | null>(null);
  const [website, setWebsite] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [recognitionError, setRecognitionError] = useState<string | null>(null);

  async function recognize(officialWebsite?: string) {
    setRecognizing(true);
    setRecognitionError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/companies/recognize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, category, websiteUrl: officialWebsite }),
      });
      const result = await response.json() as CiRecognitionResult & ActionResult;
      if (!response.ok) throw new Error(actionFailureMessage(result));
      setRecognition(result);
      if (result.state === "matched" && result.candidates.length === 1) {
        setCandidate(result.candidates[0]);
        setWebsite(result.candidates[0].officialWebsite);
      } else {
        setCandidate(null);
      }
    } catch (error) {
      setRecognitionError(error instanceof Error ? error.message : "Recognition failed.");
    } finally {
      setRecognizing(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!candidate) return;
    const submitter = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const scan = submitter?.name === "intent" && submitter.value === "scan";
    void act(
      "/api/v1/competitive-intelligence/companies",
      {
        name: candidate.name,
        category,
        websiteUrl: candidate.officialWebsite,
        logoUrl: candidate.logoUrl,
        organisationType: candidate.organisationType,
        relationships: candidate.relationships,
        updateSources: candidate.updateSources,
        recognitionState: "confirmed",
        scan,
      },
      {
        success: scan ? "Organisation saved and initial scan started." : "Organisation saved as unscanned.",
        redirect: (result) => {
          const company = result.company as { id?: string } | undefined;
          return company?.id
            ? `/competitive-intelligence/companies/${company.id}`
            : null;
        },
      },
    );
  }
  if (!candidate) {
    return (
      <div className="ci-recognition-flow">
        <form className="ci-form" onSubmit={(event) => { event.preventDefault(); void recognize(); }}>
          <div className="ci-field-grid">
            <label>
              <span>Company or organisation name</span>
              <input name="organisationName" autoFocus value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} placeholder="Acme, Inc." />
            </label>
            <label>
              <span>Category</span>
              <select value={category} onChange={(event) => setCategory(event.target.value as CiOrganisationCategory)}>
                <option value="competitor">Competitors</option>
                <option value="industry_governance">Industry governance</option>
              </select>
            </label>
          </div>
          <p className="ci-form-help">We’ll identify the official website and logo before anything is saved. This is a quick validation, not the monitoring scan.</p>
          <div className="ci-form-footer">
            <button className="button primary" type="submit" disabled={recognizing || !name.trim()}>
              {recognizing ? "Looking up organisation…" : "Find organisation"}
            </button>
            {onCancel ? <button className="button secondary" type="button" onClick={onCancel}>Cancel</button> : null}
          </div>
        </form>
        {recognition ? (
          <div className="ci-recognition-results" role="status">
            <strong>{recognition.message}</strong>
            {recognition.candidates.length ? (
              <div className="ci-recognition-candidates">
                {recognition.candidates.map((item) => (
                  <button key={item.id} type="button" onClick={() => { setCandidate(item); setWebsite(item.officialWebsite); }}>
                    <CompanyLogo name={item.name} logoUrl={item.logoUrl} />
                    <span><strong>{item.name}</strong><small>{item.domain}{item.description ? ` · ${item.description}` : ""}</small></span>
                    <span>Choose</span>
                  </button>
                ))}
              </div>
            ) : null}
            <form className="ci-manual-website" onSubmit={(event) => { event.preventDefault(); void recognize(website); }}>
              <label><span>Official website</span><input type="url" value={website} onChange={(event) => setWebsite(event.target.value)} required placeholder="https://example.org" /></label>
              <button className="button secondary" type="submit" disabled={recognizing || !name.trim() || !website.trim()}>Validate website</button>
            </form>
          </div>
        ) : null}
        {recognitionError ? <StatusMessage message={recognitionError} tone="error" /> : null}
      </div>
    );
  }
  return (
    <form className="ci-form" onSubmit={submit}>
      <div className="ci-recognition-confirmation">
        <CompanyLogo name={candidate.name} logoUrl={candidate.logoUrl} size="large" />
        <div><span>Recognised organisation</span><strong>{candidate.name}</strong><a href={candidate.officialWebsite} target="_blank" rel="noreferrer">{candidate.domain} ↗</a></div>
      </div>
      {candidate.description ? <p className="ci-form-help">{candidate.description}</p> : null}
      {candidate.organisationType ? <p className="ci-recognition-type">{candidate.organisationType}</p> : null}
      {category === "industry_governance" && (candidate.relationships.length || candidate.updateSources.length) ? (
        <div className="ci-recognition-metadata">
          <span>{candidate.relationships.length} sourced relationship{candidate.relationships.length === 1 ? "" : "s"}</span>
          <span>{candidate.updateSources.length} official update source{candidate.updateSources.length === 1 ? "" : "s"}</span>
        </div>
      ) : null}
      <p className="ci-confirm-question">Is this the right {category === "competitor" ? "company" : "organisation"}?</p>
      <div className="ci-form-footer">
        <button
          type="submit"
          name="intent"
          className="button primary"
          value="scan"
          disabled={pending}
        >
          {pending ? "Saving & scanning…" : "Save & scan"}
        </button>
        <button
          type="submit"
          name="intent"
          className="button secondary"
          value="without-scan"
          disabled={pending}
        >
          Save without scan
        </button>
        <button type="button" className="button quiet" disabled={pending} onClick={() => { setCandidate(null); setRecognition(null); }}>Correct name or website</button>
        <StatusMessage message={message} tone={tone} />
      </div>
    </form>
  );
}

export function PortfolioActions({
  category,
  companies,
  scannedCompanyIds,
  showArchived,
  scanCostAdvice,
}: {
  category: CiOrganisationCategory;
  companies: CiCompany[];
  scannedCompanyIds: string[];
  showArchived: boolean;
  scanCostAdvice: AiActionCostAdvice | null;
}) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
      dialogRef.current.querySelector<HTMLInputElement>("input[name='organisationName']")?.focus();
    }
  }, [open]);
  function closeDialog() {
    dialogRef.current?.close();
    setOpen(false);
  }
  return (
    <section className="ci-actions-panel" aria-labelledby="portfolio-actions-title">
      <div className="ci-actions-heading">
        <div><span>Portfolio controls</span><h2 id="portfolio-actions-title">Actions</h2></div>
        <span>Scoped to {category === "competitor" ? "Competitors" : "Industry governance"}</span>
      </div>
      <div className="ci-actions-menu">
        <button className="button primary" type="button" onClick={() => setOpen(true)}>Add company</button>
        <ScanUnscannedCompanies companies={companies} scannedCompanyIds={scannedCompanyIds} costAdvice={scanCostAdvice} />
        <a className="button secondary" href={showArchived
          ? `/competitive-intelligence/companies?category=${category}`
          : `/competitive-intelligence/companies?category=${category}&showArchived=1`}>
          {showArchived ? "Hide archived" : "Show archived"}
        </a>
      </div>
      {open ? (
        <dialog
          ref={dialogRef}
          className="ci-dialog"
          aria-labelledby="add-company-title"
          onCancel={(event) => { event.preventDefault(); closeDialog(); }}
          onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}
        >
          <section>
            <div className="ci-dialog-heading"><div><span>Two-stage setup</span><h2 id="add-company-title">Add company</h2></div><button type="button" aria-label="Close add company" onClick={closeDialog}>×</button></div>
            <CreateCompanyForm defaultCategory={category} onCancel={closeDialog} />
          </section>
        </dialog>
      ) : null}
    </section>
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

export function CompanyLogoForm({ company }: { company: CiCompany }) {
  const { act, pending, message, tone } = useApiAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(
      `/api/v1/competitive-intelligence/companies/${company.id}`,
      { logoUrl: String(form.get("logoUrl") ?? "") },
      { method: "PATCH", success: "Manual logo saved. Automatic discovery will not overwrite it." },
    );
  }
  return (
    <form className="ci-form ci-logo-form" onSubmit={submit}>
      <label>
        <span>Logo image URL</span>
        <input name="logoUrl" type="url" defaultValue={company.logoUrl ?? ""} placeholder="https://example.com/logo.png" />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button secondary" disabled={pending}>{pending ? "Validating…" : "Save manual logo"}</button>
        <span className="ci-form-help">PNG, JPEG, WebP, GIF, SVG, or icon · up to 2 MB.</span>
      </div>
      <StatusMessage message={message} tone={tone} />
    </form>
  );
}

export function CompanyProfileScanAction({
  companyId,
  hasScans,
  disabled = false,
  costAdvice,
}: {
  companyId: string;
  hasScans: boolean;
  disabled?: boolean;
  costAdvice: AiActionCostAdvice | null;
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
      <AiActionCostHint advice={costAdvice} detail="up to 2 AI tasks per scan" />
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
  costAdvice,
}: {
  companies: CiCompany[];
  scannedCompanyIds: string[];
  costAdvice: AiActionCostAdvice | null;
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
  if (!eligible.length) return null;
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
    <div className="ci-bulk-scan-action">
      <button
        type="button"
        className="button secondary"
        disabled={pending}
        onClick={run}
      >
        {pending ? `Scanning ${eligible.length}…` : `Scan unscanned companies (${eligible.length})`}
      </button>
      <AiActionCostHint
        advice={costAdvice}
        detail={`up to ${eligible.length * 2} AI tasks across this batch`}
      />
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

export function CompanyProfileReviewQueue({
  company,
  reviews,
}: {
  company: CiCompany;
  reviews: CiProfileReviewGroup[];
}) {
  return (
    <div className="ci-review-list">
      {reviews.map((review) => (
        <CompanyProfileReview
          key={`${review.kind}:${review.source.id}`}
          company={company}
          review={review}
        />
      ))}
    </div>
  );
}

function CompanyProfileReview({
  company,
  review,
}: {
  company: CiCompany;
  review: CiProfileReviewGroup;
}) {
  const scan = review.kind === "scan" ? review.source : null;
  const proposal = review.kind === "proposal" ? review.source : null;
  const router = useRouter();
  const { act, pending, message, tone } = useApiAction();
  const suggestions = review.source.suggestions.filter((item) => item.status === "pending");
  const knowledgeCandidates = (scan?.knowledgeCandidates ?? []).filter(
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
  const [conflicted, setConflicted] = useState(false);
  const reviewedCompanyVersion = useRef(company.updatedAt);
  useEffect(() => {
    if (reviewedCompanyVersion.current === company.updatedAt) return;
    reviewedCompanyVersion.current = company.updatedAt;
    setDecisions({});
    setEdits({});
    setMergeModes({});
    setReasons({});
    setKnowledgeDecisions({});
    setKnowledgeEdits({});
    setKnowledgeReasons({});
    setConflicted(false);
  }, [company.updatedAt]);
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
      `/api/v1/competitive-intelligence/companies/${company.id}/${scan ? "profile-scans" : "profile-proposals"}/${review.source.id}/review`,
      {
        ...(scan ? { companyUpdatedAt: company.updatedAt } : {}),
        decisions: suggestions.map((item) => ({
          suggestionId: item.id,
          decision: decisions[item.id],
          editedValue:
            decisions[item.id] === "edit"
              ? edits[item.id] ?? displayProfileValue(item.suggestedValue)
              : undefined,
          mergeMode:
            scan && decisions[item.id] !== "reject" && mergeModeEligibleFields.has(item.fieldName)
              ? mergeModes[item.id] ?? "add"
              : undefined,
          reasonCode: decisions[item.id] === "reject" ? reasons[item.id] : undefined,
        })),
        ...(scan ? { knowledgeDecisions: knowledgeCandidates.map((item) => ({
          candidateId: item.id,
          decision: knowledgeDecisions[item.id],
          editedValue:
            knowledgeDecisions[item.id] === "edit"
              ? knowledgeEdits[item.id] ?? item.statement
              : undefined,
          reasonCode: knowledgeDecisions[item.id] === "reject" ? knowledgeReasons[item.id] : undefined,
        })) } : {}),
      },
      {
        success: "Review applied and evidence history preserved.",
        onFailure: (result) => {
          if (result.code !== "COMPANY_SCAN_REVIEW_CONFLICT" && result.code !== "COMPANY_PROPOSAL_REVIEW_CONFLICT") return false;
          setConflicted(true);
          return true;
        },
      },
    );
  }
  return (
    <div className="ci-review-list" role="group" aria-label={scan ? `Profile scan ${scan.id}` : `Evidence proposal ${proposal?.id}`}>
      <div className="ci-record-topline">
        <strong>{scan ? "Profile scan" : `Evidence proposal v${proposal?.version}`}</strong>
        <span>{review.pendingCount} pending</span>
        {proposal ? <a href={`/competitive-intelligence/evidence/${proposal.evidenceId}`}>View evidence →</a> : null}
      </div>
      {proposal && proposal.companyUpdatedAt !== company.updatedAt ? (
        <div className="ci-review-version-notice ci-review-version-notice--conflict" role="alert">
          <div><strong>This proposal needs an update</strong><p>The company changed after this proposal. Open its evidence and propose an update against the latest profile.</p></div>
          <a className="button secondary" href={`/competitive-intelligence/evidence/${proposal.evidenceId}#profile-proposal`}>Open evidence</a>
        </div>
      ) : null}
      {scan && scan.companyUpdatedAt !== company.updatedAt ? (
        <div className="ci-review-version-notice">
          <div><strong>Reviewing against the latest profile</strong><p>The company changed after this scan. Current values below are the latest version, and accepted suggestions will be merged into that version.</p></div>
        </div>
      ) : null}
      {conflicted ? (
        <div className="ci-review-version-notice ci-review-version-notice--conflict" role="alert">
          <div><strong>The profile changed again while this review was open</strong><p>{scan ? "Refresh the current values, then review every suggestion again before applying." : "Refresh the current values, then open the evidence to propose an updated review."}</p></div>
          <button type="button" className="button secondary" onClick={() => router.refresh()}>Refresh latest profile</button>
        </div>
      ) : null}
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
                aria-label="Edit knowledge fact"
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
                aria-pressed={knowledgeDecisions[candidate.id] === decision}
                disabled={pending}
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
                  aria-label={`Edit ${suggestion.fieldName === "notes" ? "Context" : suggestion.fieldName}`}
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
                aria-pressed={decisions[suggestion.id] === decision}
                disabled={pending}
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
          {scan && (decisions[suggestion.id] === "accept" || decisions[suggestion.id] === "edit") &&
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
          disabled={pending || !complete || conflicted || Boolean(proposal && proposal.companyUpdatedAt !== company.updatedAt)}
          onClick={submit}
        >
          {pending ? "Applying…" : "Apply review"}
        </button>
        <NoAiCostHint>Review apply · no AI cost</NoAiCostHint>
        {!complete ? <span className="ci-form-help">Review every item in this set first.</span> : null}
        <StatusMessage message={message} tone={tone} />
      </div>
    </div>
  );
}

export function AddSourceForm({ companyId, category }: { companyId: string; category?: CiCompany["category"] }) {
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
      {category === "industry_governance" ? (
        <label className="ci-checkbox-field">
          <input type="checkbox" name="isOfficialSource" value="true" />
          <span>This is an official source — regulator, standards body, or similar</span>
        </label>
      ) : null}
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
  const [companyId, setCompanyId] = useState("");
  const governance =
    companies.find((company) => company.id === companyId)?.category === "industry_governance";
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
          <select
            name="companyId"
            required
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
          >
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
      {governance ? (
        <label className="ci-checkbox-field">
          <input type="checkbox" name="isOfficialSource" value="true" />
          <span>This is an official source — regulator, standards body, or similar</span>
        </label>
      ) : null}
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
