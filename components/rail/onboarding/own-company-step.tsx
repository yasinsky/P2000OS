"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { OwnCompanyProposal, OwnCompanyResolution } from "../../../lib/competitive-intelligence/own-company";
import { CompanyLogo } from "../../company-logo";
import { Button } from "../primitives";

type Resolution = OwnCompanyResolution & {
  existingSelf: { id: string; name: string } | null;
  existingMatches: Array<{ domain: string; companyId: string; name: string; status: string }>;
};

async function readError(response: Response, fallback: string) {
  try {
    return ((await response.json()) as { error?: string }).error ?? fallback;
  } catch {
    return fallback;
  }
}

/** Pages the lookup saw on the company's domain, kept for the step 2 scan in this browser tab. */
export const SOURCE_HINTS_KEY = (companyId: string) => `onboarding:source-hints:${companyId}`;

function storeSourceHints(companyId: string, hints: string[]) {
  try {
    if (hints.length) window.sessionStorage.setItem(SOURCE_HINTS_KEY(companyId), JSON.stringify(hints.slice(0, 8)));
  } catch {
    // The scan works without hints.
  }
}

/**
 * Step 1. One input for a name or a website. The server proposes the other half;
 * nothing is saved until Confirm, which calls the normal create endpoint with isSelf.
 */
export function OwnCompanyStep({ selfCompany }: { selfCompany: { id: string; name: string; websiteUrl: string | null } | null }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [chosen, setChosen] = useState<OwnCompanyProposal | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Wrong company or website saved: remove it with the existing archive actions and show the lookup again. */
  async function startOver(company: { id: string; name: string }) {
    if (!window.confirm(`Remove ${company.name} and everything scanned for it, then start again? This cannot be undone.`)) return;
    setPending(true);
    setError(null);
    try {
      const call = async (endpoint: string, body: Record<string, unknown>) => {
        const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error(await readError(response, `${company.name} could not be removed.`));
      };
      await call(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(company.id)}/self`, { isSelf: false });
      await call("/api/v1/competitive-intelligence/archive", { entity: "company", id: company.id, action: "archive" });
      await call("/api/v1/competitive-intelligence/archive", { entity: "company", id: company.id, action: "delete" });
      try { window.sessionStorage.removeItem(SOURCE_HINTS_KEY(company.id)); } catch { /* nothing stored */ }
      setValue("");
      setResolution(null);
      setChosen(null);
      router.replace("/onboarding?step=1", { scroll: false });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `${company.name} could not be removed.`);
    } finally {
      setPending(false);
    }
  }

  if (selfCompany) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-ink">Your company is <strong>{selfCompany.name}</strong>{selfCompany.websiteUrl ? <> · <a className="text-brand-ink hover:underline" href={selfCompany.websiteUrl} target="_blank" rel="noreferrer">{new URL(selfCompany.websiteUrl).hostname}</a></> : null}.</p>
        <p className="text-ink-muted">It is the reference point: competitor claims are contrasted with what your company says about itself. To switch to a company you already track, use &ldquo;Mark as you&rdquo; in Dataset → Companies.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outlined" disabled={pending} onClick={() => void startOver(selfCompany)}>{pending ? "Removing…" : "Wrong company or website? Start over"}</Button>
          <span className="text-xs text-ink-muted">Removes {selfCompany.name} and its scan results, then shows the lookup again.</span>
        </div>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </div>
    );
  }

  async function resolve(event: FormEvent) {
    event.preventDefault();
    const input = value.trim();
    if (!input) return;
    setPending(true);
    setError(null);
    setResolution(null);
    setChosen(null);
    const looksLikeUrl = /^https?:\/\//i.test(input) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(input);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/onboarding/resolve-own-company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(looksLikeUrl ? { websiteUrl: input } : { name: input }),
      });
      if (!response.ok) throw new Error(await readError(response, "We could not look that up."));
      const result = (await response.json()) as Resolution;
      setResolution(result);
      // A clear match is preselected; only a real tie waits for the person to choose.
      if (result.proposals.length === 1 || (result.state === "proposed" && result.proposals.length)) {
        setChosen(result.proposals[0]);
        setName(result.proposals[0].name);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not look that up.");
    } finally {
      setPending(false);
    }
  }

  async function confirm() {
    if (!chosen || !name.trim()) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/competitive-intelligence/companies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          websiteUrl: chosen.websiteUrl,
          logoUrl: chosen.logoUrl,
          category: "competitor",
          recognitionState: "confirmed",
          isSelf: true,
        }),
      });
      if (!response.ok) throw new Error(await readError(response, "Your company could not be saved."));
      const created = (await response.json().catch(() => null)) as { id?: string } | null;
      if (created?.id) storeSourceHints(created.id, chosen.sourceHints ?? []);
      // No refresh after this: it would cancel the navigation and leave the person on step 1.
      router.push("/onboarding?step=2");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your company could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function markExisting(companyId: string) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/self`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isSelf: true }),
      });
      if (!response.ok) throw new Error(await readError(response, "Could not mark the company as yours."));
      // No refresh after this: it would cancel the navigation and leave the person on step 1.
      router.push("/onboarding?step=2");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not mark the company as yours.");
    } finally {
      setPending(false);
    }
  }

  const existing = chosen ? resolution?.existingMatches.find((match) => match.domain === chosen.domain) : undefined;

  return (
    <div className="space-y-4">
      <form onSubmit={(event) => void resolve(event)} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-medium text-ink-muted">Your company name or website</span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="Acme or https://acme.com"
            maxLength={2000}
            className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
            autoFocus
          />
        </label>
        <Button type="submit" disabled={pending || !value.trim()}>{pending && !resolution ? "Looking up…" : "Find"}</Button>
      </form>
      <p className="text-xs text-ink-muted">We read your homepage or search for the name, then show what we found. Nothing is saved until you confirm.</p>
      {resolution ? (
        <div role="status" className="space-y-3 rounded-lg border border-line p-3">
          <p className="text-sm text-ink">{resolution.message}</p>
          {resolution.proposals.length > 1 ? (
            <ul className="space-y-1">
              {resolution.proposals.map((proposal) => (
                <li key={proposal.domain}>
                  <button
                    type="button"
                    aria-pressed={chosen?.domain === proposal.domain}
                    onClick={() => { setChosen(proposal); setName(proposal.name); }}
                    className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm ${chosen?.domain === proposal.domain ? "bg-brand-tint" : "hover:bg-subtle"}`}
                  >
                    <CompanyLogo name={proposal.name} logoUrl={proposal.logoUrl} />
                    <span className="min-w-0 flex-1"><span className="block font-medium text-ink">{proposal.domain}</span><span className="block truncate text-xs text-ink-muted">{proposal.description ?? proposal.websiteUrl}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {chosen ? (
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <CompanyLogo name={name || chosen.name} logoUrl={chosen.logoUrl} size="large" />
                <div className="min-w-0 text-sm">
                  <a href={chosen.websiteUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-ink hover:underline">{chosen.domain} ↗</a>
                  {chosen.description ? <p className="line-clamp-2 text-xs text-ink-muted">{chosen.description}</p> : null}
                </div>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-muted">Company name{chosen.nameSource !== "input" ? ` (from ${chosen.nameSource})` : ""}</span>
                <input value={name} onChange={(event) => setName(event.target.value)} maxLength={160} className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink" />
              </label>
              {chosen.alternativeNames.length ? (
                <p className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">Also seen:
                  {chosen.alternativeNames.map((alternative) => <button key={alternative} type="button" onClick={() => setName(alternative)} className="rounded bg-subtle px-1.5 py-0.5 text-ink hover:bg-brand-tint">{alternative}</button>)}
                </p>
              ) : null}
              {existing ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning-tint px-3 py-2 text-sm text-warning">
                  <span><strong>{existing.name}</strong> already uses this website{existing.status === "archived" ? " (archived)" : ""}.</span>
                  {existing.status === "active" ? <Button variant="outlined" disabled={pending} onClick={() => void markExisting(existing.companyId)}>Mark {existing.name} as yours</Button> : null}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={pending || !name.trim()} onClick={() => void confirm()}>{pending ? "Saving…" : "Confirm, this is us"}</Button>
                  <Button variant="text" disabled={pending} onClick={() => { setResolution(null); setChosen(null); }}>Start over</Button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
