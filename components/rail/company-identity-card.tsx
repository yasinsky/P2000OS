"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";

const MAX_ITEMS = 10;

/** One value per entry, however it was typed or pasted: commas, semicolons and line breaks separate; names keep their inner spaces. */
export const splitEntries = (text: string, splitOnSpaces: boolean) => text.split(splitOnSpaces ? /[\s,;]+/ : /[\n,;]+/).map((value) => value.trim()).filter(Boolean);

function ChipList({ label, items, onChange, placeholder, splitOnSpaces, disabled }: { label: string; items: string[]; onChange: (items: string[]) => void; placeholder: string; splitOnSpaces: boolean; disabled: boolean }) {
  const [draft, setDraft] = useState("");
  function add(text: string) {
    const added = splitEntries(text, splitOnSpaces).filter((value) => !items.some((item) => item.toLowerCase() === value.toLowerCase()));
    if (added.length) onChange([...items, ...added].slice(0, MAX_ITEMS));
    setDraft("");
  }
  return (
    <div>
      <div className="font-medium text-ink">{label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {items.length === 0 ? <span className="text-ink-muted">None</span> : null}
        {items.map((item) => (
          <span key={item} className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-1 text-ink">
            {item}
            {disabled ? null : <button type="button" aria-label={`Remove ${item}`} className="text-ink-muted hover:text-ink" onClick={() => onChange(items.filter((other) => other !== item))}>×</button>}
          </span>
        ))}
        {disabled || items.length >= MAX_ITEMS ? null : (
          <input
            aria-label={`Add to ${label}`} value={draft} placeholder={placeholder}
            className="min-w-48 flex-1 rounded border border-line-strong bg-surface px-2 py-1 text-sm text-ink"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); add(draft); } }}
            onBlur={() => add(draft)}
            onPaste={(event) => { event.preventDefault(); add(event.clipboardData.getData("text")); }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The other names a company is known by and the other domains it owns, for a company that was rebranded or runs a product site
 * elsewhere. A page on one of these domains counts as the company's own, and a file or email that names one is matched to the company.
 * Entered once, so they show as a short list with a way to add and remove, not as open text boxes.
 */
export function CompanyIdentityCard({ companyId, aliases, ownedDomains, legalEntities, nameShared = false, editable }: { companyId: string; aliases: string[]; ownedDomains: string[]; legalEntities: string[]; nameShared?: boolean; editable: boolean }) {
  const router = useRouter();
  const [names, setNames] = useState(aliases);
  const [domains, setDomains] = useState(ownedDomains);
  const [shared, setShared] = useState(nameShared);
  const [saved, setSaved] = useState({ names: aliases, domains: ownedDomains, shared: nameShared });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const changed = JSON.stringify([names, domains, shared]) !== JSON.stringify([saved.names, saved.domains, saved.shared]);

  async function save() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/v1/competitive-intelligence/companies/${encodeURIComponent(companyId)}/identity`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ aliases: names, ownedDomains: domains, nameShared: shared }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string; aliases?: string[]; ownedDomains?: string[]; nameShared?: boolean };
      if (!response.ok) throw new Error(data.error ?? "The names and domains could not be saved.");
      // Show what was kept: a pasted address becomes its domain, repeats and blanks are dropped.
      const kept = { names: data.aliases ?? names, domains: data.ownedDomains ?? domains, shared: data.nameShared ?? shared };
      setNames(kept.names); setDomains(kept.domains); setShared(kept.shared); setSaved(kept);
      setMessage({ tone: "ok", text: "Saved." });
      router.refresh();
    } catch (error) { setMessage({ tone: "error", text: error instanceof Error ? error.message : "The names and domains could not be saved." }); }
    finally { setBusy(false); }
  }

  return (
    <div className="grid gap-3 text-sm">
      <ChipList label="Also known as" items={names} onChange={setNames} placeholder="Add a name, for example the brand before a rename" splitOnSpaces={false} disabled={!editable || busy} />
      <ChipList label="Other domains it owns" items={domains} onChange={setDomains} placeholder="Add domains, for example ctrlprint.com" splitOnSpaces disabled={!editable || busy} />
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={shared} disabled={!editable || busy} onChange={(event) => setShared(event.target.checked)} />
        <span>
          Other organisations share this name
          <span className="block text-xs text-ink-muted">A match by name alone is then not enough. A file, email or mention is tied to this company only when it also carries one of its domains, and a page on another site is never confirmed as this company&apos;s own without a person checking.</span>
        </span>
      </label>
      <p className="text-xs text-ink-muted">
        Pages on these domains count as this company&apos;s own, like its website. A file, email or Slack message that names one of these is matched to this company, and searches use them too.
        {legalEntities.length ? ` Legal entities already counted as names: ${legalEntities.join(", ")}.` : ""}
      </p>
      {editable ? (changed || message ? <div className="flex flex-wrap items-center gap-3">{changed ? <Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button> : null}{message ? <span role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-danger" : "text-ink-muted"}>{message.text}</span> : null}</div> : null) : <p className="text-xs text-ink-muted">Archived · read-only.</p>}
    </div>
  );
}
