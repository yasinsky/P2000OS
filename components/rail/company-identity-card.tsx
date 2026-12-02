"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

const field = "mt-1 block w-full rounded border border-line-strong bg-surface p-2 text-sm text-ink";

/**
 * The other names a company is known by and the other domains it owns, for a company that was rebranded or runs a product site
 * elsewhere. A page on one of these domains counts as the company's own, and a file or email that names one is matched to the company.
 */
export function CompanyIdentityCard({ companyId, aliases, ownedDomains, legalEntities, editable }: { companyId: string; aliases: string[]; ownedDomains: string[]; legalEntities: string[]; editable: boolean }) {
  const router = useRouter();
  const [names, setNames] = useState(aliases.join("\n"));
  const [domains, setDomains] = useState(ownedDomains.join("\n"));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const changed = names.trim() !== aliases.join("\n") || domains.trim() !== ownedDomains.join("\n");

  async function save() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/identity`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ aliases: names.split("\n"), ownedDomains: domains.split("\n") }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string; aliases?: string[]; ownedDomains?: string[] };
      if (!response.ok) throw new Error(data.error ?? "The names and domains could not be saved.");
      // Show what was kept: a pasted address becomes its domain, repeats and blanks are dropped.
      if (data.aliases) setNames(data.aliases.join("\n"));
      if (data.ownedDomains) setDomains(data.ownedDomains.join("\n"));
      setMessage({ tone: "ok", text: "Saved." });
      router.refresh();
    } catch (error) { setMessage({ tone: "error", text: error instanceof Error ? error.message : "The names and domains could not be saved." }); }
    finally { setBusy(false); }
  }

  return (
    <div className="grid gap-3 text-sm">
      <label className="block">Also known as
        <textarea aria-label="Also known as" className={`${field} min-h-20`} value={names} disabled={!editable || busy} maxLength={1200} onChange={(event) => setNames(event.target.value)} placeholder={"One name per line, for example the brand before a rename"} />
      </label>
      <label className="block">Other domains it owns
        <textarea aria-label="Other domains it owns" className={`${field} min-h-20`} value={domains} disabled={!editable || busy} maxLength={1200} onChange={(event) => setDomains(event.target.value)} placeholder={"One domain per line, for example ctrlprint.com"} />
      </label>
      <p className="text-xs text-ink-muted">
        Pages on these domains count as this company&apos;s own, like its website. A file, email or Slack message that names one of these is matched to this company, and searches use them too.
        {legalEntities.length ? ` Legal entities already counted as names: ${legalEntities.join(", ")}.` : ""}
      </p>
      {editable ? <div className="flex flex-wrap items-center gap-3"><Button disabled={busy || !changed} onClick={() => void save()}>{busy ? "Saving…" : "Save names and domains"}</Button>{message ? <span role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-danger" : "text-ink-muted"}>{message.text}</span> : null}</div> : <p className="text-xs text-ink-muted">Archived · read-only.</p>}
    </div>
  );
}
