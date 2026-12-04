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
  CiOrganisationCategory,
} from "../lib/competitive-intelligence/types";
import type { CiRecognitionCandidate, CiRecognitionResult } from "../lib/competitive-intelligence/recognition";
import { CI_REJECTION_REASONS, CI_TAXONOMY, type CiTaxonomySlug } from "../lib/competitive-intelligence/types";
import { CLASSIFICATION_GROUPS, CLASSIFICATION_GUIDE, classificationLabel } from "../lib/competitive-intelligence/classification-guide";
import { CompanyLogo } from "./company-logo";
import { useToast, type ToastAction } from "./rail/toast";
import { staleLinksNotice } from "../lib/competitive-intelligence/stale-links";
import { explainProblem, type ProblemFix } from "../lib/problem-hints";
import { WorkingContextLink } from "./rail/working-context-link";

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
  // Codes and operation ids stay in the API payload and logs; people read the reason,
  // or, for a known cause, what to do about it.
  return explainProblem({ code: failureCode, message: reason })?.message ?? reason;
}

function failureFix(result: ActionResult): ProblemFix | undefined {
  const failureCode = result.code ?? (typeof result.failureCode === "string" ? result.failureCode : undefined);
  const reason = result.error ?? (typeof result.unresolvedReason === "string" ? result.unresolvedReason : undefined);
  return explainProblem({ code: failureCode, message: reason })?.fix;
}

export function useApiAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "error">("success");
  const [fix, setFix] = useState<ProblemFix | undefined>(undefined);
  const toast = useToast();
  const controller = useRef<AbortController | null>(null);

  /** Stops waiting for the running request; the server is told too, so it records the stop instead of a failure. */
  function stop() {
    controller.current?.abort();
  }

  async function act(
    endpoint: string,
    body: Record<string, unknown> = {},
    options: {
      method?: string;
      success?: string;
      redirect?: (result: ActionResult) => string | null;
      onFailure?: (result: ActionResult) => boolean;
      /** Says what the server actually did, from its result; falls back to `success`. */
      describe?: (result: ActionResult) => string | undefined;
      /** One follow-up button on the status message, e.g. "Go to next review item". */
      toastAction?: (result: ActionResult) => ToastAction | undefined;
      /** Runs after the page refresh is requested, e.g. to bring the next review set into view. */
      onSuccess?: (result: ActionResult) => void;
    } = {},
  ) {
    setMessage(null);
    setFix(undefined);
    window.dispatchEvent(new Event("ci-operations-refresh"));
    startTransition(async () => {
      let failedFix: ProblemFix | undefined;
      // A lost response is not a failure: the server may have saved the change. A 409 means the
      // state already moved on (a replay, or another decision). Both refresh to show what is saved.
      let lost = false;
      let conflict = false;
      try {
        controller.current = new AbortController();
        let response: Response;
        let result: ActionResult;
        try {
          response = await fetch(endpoint, {
            method: options.method ?? "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.current.signal,
          });
          result = await response.json() as ActionResult;
        } catch (networkError) {
          if (networkError instanceof DOMException && networkError.name === "AbortError") throw networkError;
          lost = true;
          throw networkError;
        }
        conflict = response.status === 409;
        if (!response.ok) {
          failedFix = failureFix(result);
          if (options.onFailure?.(result)) {
            setTone("error");
            setMessage(actionFailureMessage(result));
            setFix(failedFix);
            toast?.show({ message: actionFailureMessage(result), tone: "error", action: failedFix });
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
          failedFix = failureFix(result);
          throw new Error(actionFailureMessage(
            result,
            `The operation finished as ${result.status}. Open the scan status for details.`,
          ));
        }
        const stale = staleLinksNotice(endpoint, result);
        const said = options.describe?.(result) ?? options.success ?? "Saved.";
        setTone("success");
        setMessage(stale ? `${said} ${stale.message}` : said);
        toast?.show(stale
          ? { message: `${said} ${stale.message}`, tone: "info", action: stale.action ?? options.toastAction?.(result) }
          : { message: said, tone: "success", action: options.toastAction?.(result) });
        const redirect = options.redirect?.(result);
        if (redirect) router.push(redirect);
        router.refresh();
        options.onSuccess?.(result);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          const stopped = "Stopped. Nothing was saved from this run; you can start it again any time.";
          setTone("success");
          setMessage(stopped);
          toast?.show({ message: stopped, tone: "info" });
          router.refresh();
          return;
        }
        let failure = error instanceof Error ? error.message : "The action could not be completed.";
        if (lost) {
          failure = "The response was lost, so the outcome is not known. The page was refreshed to show what was saved; check it before trying again.";
          router.refresh();
        } else if (conflict) {
          failure = `${failure} The page was refreshed to show the current state.`;
          router.refresh();
        }
        setTone("error");
        setMessage(failure);
        setFix(failedFix);
        toast?.show({ message: failure, tone: "error", action: failedFix });
      } finally {
        window.dispatchEvent(new Event("ci-operations-refresh"));
      }
    });
  }

  return { act, stop, pending, message, tone, fix, setMessage };
}

export function StatusMessage({ message, tone, fix }: { message: string | null; tone: "success" | "error"; fix?: ProblemFix }) {
  const toast = useToast();
  // Inside the app shell, successes are announced by the bottom status message instead.
  if (toast && tone === "success") return null;
  return message ? (
    <p className={`ci-form-message ci-form-message--${tone}`} role="status">
      {message}
      {tone === "error" && fix ? <>{" "}<WorkingContextLink prefetch={false} href={fix.href} className="text-link">{fix.label} →</WorkingContextLink></> : null}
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
  const { act, pending, message, tone, fix } = useApiAction();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<CiOrganisationCategory>(defaultCategory);
  const [recognition, setRecognition] = useState<CiRecognitionResult | null>(null);
  const [candidate, setCandidate] = useState<CiRecognitionCandidate | null>(null);
  const [website, setWebsite] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [recognitionError, setRecognitionError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{ id: string; name: string; status: string } | null>(null);
  const router = useRouter();

  async function restoreExisting() {
    if (!existing) return;
    const response = await fetch(`/api/v1/competitive-intelligence/companies/${existing.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active" }),
    });
    if (response.ok) router.push(`/competitive-intelligence/companies/${existing.id}`);
  }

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
        onFailure: (result) => {
          const found = (result.details as { existing?: { id: string; name: string; status: string } } | undefined)?.existing;
          if (result.code !== "COMPANY_ALREADY_EXISTS" || !found) return false;
          setExisting(found);
          return true;
        },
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
      {existing ? (
        <div className="ci-duplicate-notice" role="status">
          <p><strong>{existing.name}</strong> is already in your portfolio{existing.status === "archived" ? " (archived)" : ""}.</p>
          <div className="ci-form-footer">
            <a className="button primary" href={`/competitive-intelligence/companies/${existing.id}`}>Open {existing.name}</a>
            {existing.status === "archived" ? <button type="button" className="button secondary" onClick={() => void restoreExisting()}>Restore</button> : null}
            <button type="button" className="button quiet" onClick={() => { setExisting(null); setCandidate(null); setRecognition(null); }}>Try another name</button>
          </div>
        </div>
      ) : (
        <>
          <p className="ci-confirm-question">Is this the right {category === "competitor" ? "company" : "organisation"}?</p>
          <div className="ci-form-footer">
            <button type="submit" name="intent" className="button primary" value="scan" disabled={pending}>
              {pending ? "Saving & scanning…" : "Save & scan"}
            </button>
            <button type="submit" name="intent" className="button secondary" value="without-scan" disabled={pending}>
              Save without scan
            </button>
            <button type="button" className="button quiet" disabled={pending} onClick={() => { setCandidate(null); setRecognition(null); }}>Correct name or website</button>
            <StatusMessage message={message} tone={tone} fix={fix} />
          </div>
        </>
      )}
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
  const [what, setWhat] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      if (document.hidden) return;
      let active = false;
      try {
        const response = await fetch(
          `/api/v1/competitive-intelligence/operations?state=working&companyId=${companyId}`,
          { cache: "no-store" },
        );
        if (response.ok) {
          // Only work that is executing now locks edits; a scan waiting for review does not.
          const result = await response.json() as { operations?: Array<{ message?: string | null; stage?: string | null; state?: string }> };
          active = Boolean(result.operations?.length);
          const first = result.operations?.[0];
          if (!cancelled) {
            setLocked(active);
            setWhat(first ? `${first.state === "queued" ? "Queued" : "Running"}: ${first.message || first.stage?.replaceAll("_", " ") || "task in progress"}` : null);
          }
        }
      } catch {
        // Leave the current lock state unchanged on a transient poll failure.
      }
      if (!cancelled) timer = setTimeout(poll, active ? 4_000 : 30_000);
    }

    function refresh() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      // A tab nobody is looking at doesn't check; it catches up when shown again.
      if (!document.hidden) void poll();
    }
    refresh();
    window.addEventListener("ci-operations-refresh", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("ci-operations-refresh", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [companyId]);

  if (locked) {
    return (
      <div className="empty-state">
        <strong>A task is running for this company</strong>
        <p>{lockedMessage} Other companies and pages remain fully available.</p>
        {what ? <p className="text-xs text-ink-muted">{what}</p> : null}
      </div>
    );
  }
  return <>{children}</>;
}

export function CompanyProfileForm({ company, regulator = false }: { company: CiCompany; regulator?: boolean }) {
  const { act, pending, message, tone, fix } = useApiAction();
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
          <span>{regulator ? "Official name" : "Official company name"}</span>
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
      {regulator ? null : (
        <>
          <label>
            <span>Product URLs</span>
            <textarea name="productUrls" rows={3} defaultValue={company.productUrls.join("\n")} />
          </label>
          <label>
            <span>Social account URLs</span>
            <textarea name="socialUrls" rows={3} defaultValue={company.socialUrls.join("\n")} />
          </label>
        </>
      )}
      <label>
        <span>Context</span>
        <textarea name="notes" rows={4} maxLength={4000} defaultValue={company.notes ?? ""} />
      </label>
      <div className="ci-form-footer">
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </button>
        <StatusMessage message={message} tone={tone} fix={fix} />
      </div>
    </form>
  );
}

export function CompanyLogoForm({ company }: { company: CiCompany }) {
  const { act, pending, message, tone, fix } = useApiAction();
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
      <StatusMessage message={message} tone={tone} fix={fix} />
    </form>
  );
}

export function CompanyProfileScanAction({
  companyId,
  hasScans,
  disabled = false,
  label,
  primary = false,
}: {
  companyId: string;
  hasScans: boolean;
  disabled?: boolean;
  label?: string;
  primary?: boolean;
}) {
  const { act, pending, message, tone, fix } = useApiAction();
  const trigger = hasScans ? "manual" : "initial";
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className={primary ? "button primary" : "button secondary"}
        disabled={pending || disabled}
        title="Runs up to 2 AI tasks; spend is tracked in Dashboards."
        onClick={() => void act(
          `/api/v1/competitive-intelligence/companies/${companyId}/profile-scans`,
          { trigger },
          {
            success: hasScans
              ? "Company scan refreshed."
              : "Initial company scan completed.",
            describe: (result) => result.idempotent === true
              ? "This scan was already recorded, so nothing new was run. The page shows its saved result."
              : undefined,
          },
        )}
      >
        {pending
          ? "Collecting & analyzing…"
          : label ?? (hasScans
            ? "Refresh company scan"
            : "Run initial scan")}
      </button>
      <StatusMessage message={message} tone={tone} fix={fix} />
    </div>
  );
}

export function FindOfficialSourcesAction({ companyId, disabled = false }: { companyId: string; disabled?: boolean }) {
  const { act, pending, message, tone, fix } = useApiAction();
  return (
    <div className="ci-inline-action">
      <button
        type="button"
        className="button secondary"
        disabled={pending || disabled}
        title="Reads the company's own site politely (robots-aware, spaced requests). Confirmed own-domain sources are added; the rest are proposed."
        onClick={() => void act(
          `/api/v1/competitive-intelligence/companies/${companyId}/source-discovery`,
          {},
          { success: "Official source search finished. New sources appear in the register." },
        )}
      >
        {pending ? "Finding sources…" : "Find official sources"}
      </button>
      <StatusMessage message={message} tone={tone} fix={fix} />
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
  const { act, pending, message, tone, fix } = useApiAction();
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
        <StatusMessage message={message} tone={tone} fix={fix} />
      </div>
    </form>
  );
}

export function ScanUnscannedCompanies({
  companies,
  scannedCompanyIds,
  className = "button secondary",
}: {
  companies: CiCompany[];
  scannedCompanyIds: string[];
  className?: string;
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
        className={className}
        disabled={pending}
        onClick={run}
        title={`Runs up to ${eligible.length * 2} AI tasks; spend is tracked in Dashboards.`}
      >
        {pending ? `Scanning ${eligible.length}…` : `Scan unscanned companies (${eligible.length})`}
      </button>
      <StatusMessage message={progress} tone={tone} />
    </div>
  );
}

export function displayProfileValue(value: unknown) {
  return Array.isArray(value) ? value.join("\n") : String(value ?? "");
}

export const mergeModeEligibleFields = new Set([
  "legalEntities",
  "productUrls",
  "socialUrls",
  "notes",
]);

export function RejectionReasonSelect({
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

export function AddSourceForm({ companyId, category }: { companyId: string; category?: CiCompany["category"] }) {
  const { act, pending, message, tone, fix } = useApiAction();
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
        <StatusMessage message={message} tone={tone} fix={fix} />
      </div>
    </form>
  );
}

export function AddEvidenceForm({ companies }: { companies: CiCompany[] }) {
  const { act, pending, message, tone, fix } = useApiAction();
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
        <StatusMessage message={message} tone={tone} fix={fix} />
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
  stoppable = false,
}: {
  endpoint: string;
  body?: Record<string, unknown>;
  children: ReactNode;
  pendingLabel?: string;
  success?: string;
  className?: string;
  /** Shows a Stop button while the request runs (long AI work). */
  stoppable?: boolean;
  redirectResult?: {
    key: string;
    prefix: string;
  };
  method?: string;
}) {
  const { act, stop, pending, message, tone, fix } = useApiAction();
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
      {pending && stoppable ? <button type="button" className="button secondary" onClick={stop}>Stop</button> : null}
      <StatusMessage message={message} tone={tone} fix={fix} />
    </div>
  );
}

export function ClassificationForm({
  evidenceId,
  selectedLabels,
  showRegulatory = false,
}: {
  evidenceId: string;
  selectedLabels: string[];
  /** Regulatory labels open by default for governance bodies. */
  showRegulatory?: boolean;
}) {
  const { act, pending, message, tone, fix } = useApiAction();
  const saved = CI_TAXONOMY.filter(([, label]) => selectedLabels.includes(label)).map(([slug]) => slug as CiTaxonomySlug);
  const [selected, setSelected] = useState<CiTaxonomySlug[]>(saved);
  const dirty = selected.length !== saved.length || selected.some((slug) => !saved.includes(slug));
  function toggle(slug: CiTaxonomySlug) {
    setSelected((current) => (current.includes(slug) ? current.filter((entry) => entry !== slug) : [...current, slug]));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act(
      `/api/v1/competitive-intelligence/evidence/${evidenceId}/classifications`,
      { slugs: selected },
      { success: selected.length ? `Tags saved: ${selected.map(classificationLabel).join(", ")}.` : "All tags removed." },
    );
  }
  const audiences = [...new Set(selected.flatMap((slug) => CLASSIFICATION_GUIDE[slug].audience.split(", ")))];
  return (
    <form className="ci-form ci-classify" onSubmit={submit}>
      <div className="ci-classify-groups">
        {CLASSIFICATION_GROUPS.map((group) => {
          const body = (
            <div className="ci-classify-options">
              {group.slugs.map((slug) => (
                <label className="ci-check" key={slug} title={CLASSIFICATION_GUIDE[slug].meaning}>
                  <input type="checkbox" name="slugs" value={slug} checked={selected.includes(slug)} onChange={() => toggle(slug)} />
                  <span><strong>{classificationLabel(slug)}</strong><small>{CLASSIFICATION_GUIDE[slug].meaning}</small></span>
                </label>
              ))}
            </div>
          );
          const open = group.id !== "regulatory" || showRegulatory || group.slugs.some((slug) => selected.includes(slug));
          return group.id === "regulatory" ? (
            <details key={group.id} open={open} className="ci-classify-group">
              <summary><strong>{group.title}</strong> <span>{group.hint}</span></summary>
              {body}
            </details>
          ) : (
            <fieldset key={group.id} className="ci-classify-group">
              <legend><strong>{group.title}</strong> <span>{group.hint}</span></legend>
              {body}
            </fieldset>
          );
        })}
      </div>
      <aside className="ci-classify-impact" aria-live="polite" aria-label="What your tags mean">
        <h4>What these tags mean</h4>
        {selected.length ? (
          <>
            <p className="ci-form-help">Likely readers: {audiences.join(", ")}.</p>
            <table>
              <thead><tr><th>Tag</th><th>Product</th><th>Sales</th><th>Business</th></tr></thead>
              <tbody>
                {selected.map((slug) => (
                  <tr key={slug}>
                    <th scope="row">{classificationLabel(slug)}</th>
                    <td>{CLASSIFICATION_GUIDE[slug].product}</td>
                    <td>{CLASSIFICATION_GUIDE[slug].sales}</td>
                    <td>{CLASSIFICATION_GUIDE[slug].business}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : <p className="ci-form-help">No tags yet. Pick the ones that describe what this evidence is about; each shows who it matters to and what it affects.</p>}
        <div className="ci-form-footer">
          <button type="submit" className="button primary" disabled={pending || !dirty}>
            {pending ? "Saving…" : dirty ? "Save tags" : "Tags saved"}
          </button>
          {dirty ? <span className="ci-form-help">Unsaved changes. The evidence itself is never altered; a new tag state is added.</span> : null}
          <StatusMessage message={message} tone={tone} fix={fix} />
        </div>
      </aside>
    </form>
  );
}

export function InsightFeedbackForm({ insightId }: { insightId: string }) {
  const { act, pending, message, tone, fix } = useApiAction();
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
        <StatusMessage message={message} tone={tone} fix={fix} />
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
  const { act, pending, message, tone, fix } = useApiAction();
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
        <StatusMessage message={message} tone={tone} fix={fix} />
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

type CaptureOutcome = { status: "not_started" | "running" | "stale" | "failed" | "blocked" | "unchanged" | "captured"; message?: string; evidenceId?: string | null; error?: string; code?: string };
const captureKey = (sourceId: string) => `capture-source:v1:${sourceId}`;
function captureStore() { try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; } }
const readCaptureId = (sourceId: string) => { try { return captureStore()?.getItem(captureKey(sourceId)) ?? null; } catch { return null; } };
const saveCaptureId = (sourceId: string, id: string) => { try { captureStore()?.setItem(captureKey(sourceId), id); } catch { /* the server outcome is still authoritative */ } };
const clearCaptureId = (sourceId: string) => { try { captureStore()?.removeItem(captureKey(sourceId)); } catch { /* nothing to clear */ } };

/**
 * Capture a source now. The request reference is saved before the POST, so a lost response, a
 * refresh or a repeated click reads the saved outcome instead of scanning twice. The message
 * says what actually happened (new evidence, unchanged, still running, blocked, failed) and
 * links the exact evidence.
 */
export function CaptureSourceButton({ sourceId, label = "Capture", className = "button secondary" }: { sourceId: string; label?: string; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const base = `/api/v1/competitive-intelligence/sources/${encodeURIComponent(sourceId)}/scan`;
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<CaptureOutcome | null>(null);
  const [fix, setFix] = useState<ProblemFix | undefined>(undefined);
  const [watch, setWatch] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function status(id: string): Promise<CaptureOutcome | null> {
    try {
      const response = await fetch(`${base}?requestId=${encodeURIComponent(id)}`, { cache: "no-store" });
      return response.ok ? await response.json() as CaptureOutcome : null;
    } catch { return null; }
  }

  useEffect(() => {
    const id = watch ?? readCaptureId(sourceId);
    if (!id) return;
    let live = true;
    const tick = async () => {
      const result = await status(id);
      if (!live) return;
      if (!result) { setOutcome({ status: "failed", message: "The saved capture status could not be read. Earlier evidence is unchanged." }); return; }
      if (result.status === "not_started") { setOutcome(null); return; }
      setOutcome(result);
      if (result.status === "running") timer.current = setTimeout(() => void tick(), 5000);
      else router.refresh();
    };
    void tick();
    return () => { live = false; if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status only closes over the stable endpoint
  }, [watch, sourceId, router]);

  async function capture() {
    setPending(true); setOutcome(null); setFix(undefined);
    try {
      let id = readCaptureId(sourceId);
      const prior = id ? await status(id) : null;
      if (id && prior?.status === "running") { setOutcome(prior); setWatch(id); return; }
      // Reuse the reference only when the server never saw it (a lost request); otherwise this is a new capture.
      if (!id || prior?.status !== "not_started") id = crypto.randomUUID();
      saveCaptureId(sourceId, id);
      window.dispatchEvent(new Event("ci-operations-refresh"));
      let result: CaptureOutcome;
      try {
        const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: id }) });
        const body = await response.json() as CaptureOutcome & ActionResult;
        if (!response.ok) {
          setFix(failureFix(body));
          setOutcome({ status: "failed", message: actionFailureMessage(body) });
          return;
        }
        result = body;
      } catch {
        // The response was lost: ask the server what happened instead of guessing.
        const recovered = await status(id);
        if (!recovered || recovered.status === "not_started") { setOutcome({ status: "failed", message: "The request did not complete and nothing was saved. Try again." }); return; }
        result = recovered;
      }
      if (result.status === "running") { setOutcome(result); setWatch(id); return; }
      setOutcome(result);
      if (result.status === "captured" || result.status === "unchanged") {
        clearCaptureId(sourceId); // the evidence itself is now the durable result
        toast?.show({ message: result.status === "captured" ? "New evidence collected." : "Source checked; nothing changed.", tone: "success" });
      }
      router.refresh();
    } finally {
      setPending(false);
      window.dispatchEvent(new Event("ci-operations-refresh"));
    }
  }

  const failed = outcome && (outcome.status === "failed" || outcome.status === "blocked" || outcome.status === "stale");
  const evidence = outcome?.evidenceId ? <> <WorkingContextLink prefetch={false} className="text-link" href={`/competitive-intelligence/evidence/${encodeURIComponent(outcome.evidenceId)}`}>Open evidence →</WorkingContextLink></> : null;
  return (
    <div className="ci-inline-action">
      <button type="button" className={className} disabled={pending || outcome?.status === "running"} onClick={() => void capture()}>
        {pending ? "Capturing…" : outcome?.status === "running" ? "Capturing, checking status…" : failed ? "Capture again" : label}
      </button>
      <p role="status" aria-live="polite" className={outcome ? `ci-form-message ci-form-message--${failed ? "error" : "success"}` : undefined}>
        {outcome?.status === "captured" ? <>New evidence collected.{evidence}</>
          : outcome?.status === "unchanged" ? <>Checked: the source is unchanged since its last capture, so no new evidence was added.{evidence}</>
          : outcome?.status === "running" ? "Capture is running. This page checks every five seconds."
          : outcome ? <>{outcome.message ?? outcome.error ?? "The capture did not finish."}{fix ? <>{" "}<WorkingContextLink prefetch={false} href={fix.href} className="text-link">{fix.label} →</WorkingContextLink></> : null}</>
          : null}
      </p>
    </div>
  );
}
