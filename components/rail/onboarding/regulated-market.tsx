"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CiRecognitionCandidate, CiRecognitionResult } from "../../../lib/competitive-intelligence/recognition";
import { Button, Pill } from "../primitives";
import { enqueueCompanyScans } from "./background-jobs";

type Row = { name: string; state: "idle" | "looking" | "found" | "not_found" | "added" | "failed"; candidate?: CiRecognitionCandidate; website?: string; message?: string };

const emptyRows = (): Row[] => [{ name: "", state: "idle" }, { name: "", state: "idle" }, { name: "", state: "idle" }];

async function json<T>(response: Response): Promise<T & { error?: string }> {
  return (await response.json().catch(() => ({}))) as T & { error?: string };
}

/**
 * Step 5 entry point for market rules. A yes asks for one to three governing
 * organisations; each is looked up for its official website, shown for confirmation, then
 * added as a regulator and scanned in the background. Its dated publications become
 * candidates for the timeline like any other event. Nothing is saved before Add.
 */
export function RegulatedMarket({ regulated, regulators, slotsLeft }: {
  regulated: boolean | null;
  regulators: Array<{ id: string; name: string; websiteUrl: string | null; scanState: string }>;
  slotsLeft: number;
}) {
  const router = useRouter();
  const [answer, setAnswer] = useState<boolean | null>(regulated ?? (regulators.length ? true : null));
  const [rows, setRows] = useState<Row[]>(emptyRows);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (index: number, update: Partial<Row>) => setRows((current) => current.map((row, position) => (position === index ? { ...row, ...update } : row)));

  async function choose(value: boolean) {
    setAnswer(value);
    await fetch("/api/v1/competitive-intelligence/onboarding/direction", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ regulated: value }) }).catch(() => undefined);
  }

  async function lookUp() {
    setBusy(true);
    setError(null);
    await Promise.all(rows.map(async (row, index) => {
      const name = row.name.trim();
      if (!name || row.state === "added") return;
      patch(index, { state: "looking", message: undefined });
      try {
        const response = await fetch("/api/v1/competitive-intelligence/companies/recognize", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, category: "industry_governance" }),
        });
        const result = await json<CiRecognitionResult>(response);
        if (!response.ok) throw new Error(result.error ?? "The lookup failed.");
        const candidate = result.candidates[0];
        if (!candidate) patch(index, { state: "not_found", message: result.message || "No official website found. Check the name, or add it in Dataset → Regulators with its website." });
        else patch(index, { state: "found", candidate, website: candidate.officialWebsite });
      } catch (caught) {
        patch(index, { state: "not_found", message: caught instanceof Error ? caught.message : "The lookup failed." });
      }
    }));
    setBusy(false);
  }

  async function add() {
    setBusy(true);
    setError(null);
    const added: Array<{ companyId: string; name: string }> = [];
    for (const [index, row] of rows.entries()) {
      if (row.state !== "found" || !row.candidate) continue;
      try {
        const response = await fetch("/api/v1/competitive-intelligence/companies", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: row.candidate.name, category: "industry_governance", websiteUrl: row.website || row.candidate.officialWebsite,
            logoUrl: row.candidate.logoUrl, organisationType: row.candidate.organisationType, relationships: row.candidate.relationships,
            updateSources: row.candidate.updateSources, recognitionState: "confirmed", scan: false,
          }),
        });
        const result = await json<{ company?: { id: string; name: string }; details?: { existing?: { id: string; name: string } } }>(response);
        const company = result.company ?? result.details?.existing;
        if (!company) throw new Error(result.error ?? "Could not be added.");
        added.push({ companyId: company.id, name: company.name });
        patch(index, { state: "added" });
      } catch (caught) {
        patch(index, { state: "failed", message: caught instanceof Error ? caught.message : "Could not be added." });
      }
    }
    // Official sources are found by the scan; it runs in the background like competitor scans.
    enqueueCompanyScans(added);
    setBusy(false);
    if (added.length) router.refresh();
  }

  const found = rows.filter((row) => row.state === "found").length;
  return (
    <section aria-labelledby="regulated-market-title" className="rounded-xl border border-line p-3 md:p-4">
      <h3 id="regulated-market-title" className="text-sm font-medium text-ink">Is your company working in a regulated market?</h3>
      <p className="mt-1 max-w-2xl text-xs text-ink-muted">Rules, standards and consultations shape what competitors can promise. If your market has governing organisations, their official publications can sit on the same timeline as market context.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Regulated market">
        {([[true, "Yes"], [false, "No"]] as const).map(([value, label]) => (
          <button key={label} type="button" role="radio" aria-checked={answer === value} onClick={() => void choose(value)} className={`rounded-full px-4 py-1.5 text-sm ${answer === value ? "bg-brand font-medium text-on-brand" : "bg-subtle text-ink-muted hover:text-ink"}`}>{label}</button>
        ))}
      </div>
      {regulators.length ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {regulators.map((regulator) => (
            <li key={regulator.id}><Pill tone="info">{regulator.name}{regulator.scanState === "unscanned" ? " · not scanned yet" : regulator.scanState === "scanning" ? " · scanning" : ""}</Pill></li>
          ))}
        </ul>
      ) : null}
      {answer === false ? <p className="mt-3 text-xs text-ink-muted">Noted. You can add regulators later in Dataset → Regulators.</p> : null}
      {answer ? (
        slotsLeft > 0 ? (
          <form className="mt-3 space-y-2" onSubmit={(event) => { event.preventDefault(); void lookUp(); }}>
            <p className="text-xs text-ink-muted">Name one to three governing organisations (a regulator, a standards body, an industry authority). We look up each official website first; nothing is saved until you add them.</p>
            {rows.slice(0, Math.min(3, slotsLeft)).map((row, index) => (
              <div key={index} className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:items-center">
                <input
                  value={row.name}
                  disabled={busy || row.state === "added"}
                  onChange={(change) => patch(index, { name: change.target.value, state: "idle", candidate: undefined, message: undefined })}
                  placeholder={["e.g. European Banking Authority", "e.g. ISO", "Optional third organisation"][index]}
                  aria-label={`Governing organisation ${index + 1}`}
                  className="min-w-0 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                />
                <p className="min-w-0 text-xs text-ink-muted">
                  {row.state === "looking" ? "Looking up the official website…" : null}
                  {row.state === "found" && row.candidate ? <><span className="font-medium text-ink">{row.candidate.name}</span> · <a href={row.website} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">{row.candidate.domain} ↗</a>{row.candidate.description ? ` · ${row.candidate.description.slice(0, 120)}` : ""}</> : null}
                  {row.state === "added" ? <span className="text-success">Added. Its official sources are being scanned in the background.</span> : null}
                  {row.state === "not_found" || row.state === "failed" ? <span className="text-danger">{row.message}</span> : null}
                </p>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="outlined" disabled={busy || !rows.some((row) => row.name.trim() && row.state !== "added")}>{busy ? "Working…" : "Find official websites"}</Button>
              <Button disabled={busy || !found} onClick={() => void add()}>Add {found || ""} &amp; scan official sources</Button>
            </div>
            <p className="text-xs text-ink-muted">After the scan, approve which official sources may be checked for regulatory updates in Dataset → Regulators. Regulator events appear on the timeline as candidates until you accept them.</p>
          </form>
        ) : <p className="mt-3 text-xs text-ink-muted">The portfolio already holds the maximum number of governing organisations. Manage them in Dataset → Regulators.</p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </section>
  );
}
