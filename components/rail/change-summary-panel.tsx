"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { buildSummary } from "../../lib/competitive-intelligence/change-summary";
import type { ChangeRow, Coverage } from "../../lib/competitive-intelligence/changes";
import { browserSessionStore } from "../../lib/ask-session";

const CONCISE_DEFAULT = 5;

type Saved = { selected: string[]; why: string };
const key = (companyId: string, periodKey: string) => `change-summary:v1:${companyId}:${periodKey}`;

function load(storageKey: string, valid: Set<string>): Saved | null {
  try {
    const value: unknown = JSON.parse(browserSessionStore()?.getItem(storageKey) ?? "null");
    if (!value || typeof value !== "object") return null;
    const { selected, why } = value as Partial<Saved>;
    return { selected: Array.isArray(selected) ? selected.filter((id): id is string => typeof id === "string" && valid.has(id)) : [], why: typeof why === "string" ? why.slice(0, 2000) : "" };
  } catch { return null; }
}

type Props = { companyId: string; companyName: string; periodLabel: string; periodKey: string; changes: ChangeRow[]; coverage: Pick<Coverage, "state" | "explanation"> };

/**
 * A short cited paragraph for Slack. The draft is rebuilt from the selected accepted changes and the
 * author's own interpretation; the selection and interpretation survive an evidence round trip in
 * this tab. Copying posts nothing.
 */
export function ChangeSummaryPanel(props: Props) {
  // The saved draft lives in browser storage, so the interactive part renders only after hydration.
  const ready = useSyncExternalStore(() => () => undefined, () => true, () => false);
  return ready ? <Panel {...props} /> : (
    <details className="rounded-lg border border-line px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-ink">Draft a cited summary to paste into Slack</summary>
      <p className="mt-2 text-xs text-ink-muted">Loading the summary tools…</p>
    </details>
  );
}

function Panel({ companyId, companyName, periodLabel, periodKey, changes, coverage }: Props) {
  const storageKey = key(companyId, periodKey);
  const valid = useMemo(() => new Set(changes.map((change) => change.id)), [changes]);
  const [saved] = useState(() => load(storageKey, valid));
  const [selected, setSelected] = useState<string[]>(() => saved?.selected ?? changes.filter((change) => change.inDossier).slice(0, CONCISE_DEFAULT).map((change) => change.id));
  const [why, setWhy] = useState(saved?.why ?? "");
  // Coming back from evidence reopens a draft that was already started.
  const [open, setOpen] = useState(Boolean(saved));
  const [status, setStatus] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    try { browserSessionStore()?.setItem(storageKey, JSON.stringify({ selected, why } satisfies Saved)); } catch { /* the draft is still usable without recovery */ }
  }, [storageKey, selected, why]);

  const draft = useMemo(() => buildSummary({
    companyName, periodLabel, coverage, why, origin: window.location.origin, totalInPeriod: changes.length,
    selected: changes.filter((change) => selected.includes(change.id)),
  }), [companyName, periodLabel, coverage, why, changes, selected]);

  function toggle(id: string) {
    setStatus(null);
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(draft.text);
      setStatus({ tone: "success", text: `Copied ${draft.included} ${draft.included === 1 ? "change" : "changes"} with source links. Nothing was posted.${draft.warnings.length ? ` ${draft.warnings.join(" ")}` : ""}` });
    } catch {
      setStatus({ tone: "error", text: "Copy was blocked by the browser. Select the text in the box and copy it yourself. Nothing was posted." });
    }
  }

  return (
    <details className="rounded-lg border border-line px-3 py-2" id={`summary-${companyId}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-medium text-ink">Draft a cited summary to paste into Slack</summary>
    <div className="mt-3 space-y-3 text-sm">
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-ink">Include (a short list reads best)</legend>
        {changes.map((change) => (
          <label key={change.id} className="flex min-h-6 items-start gap-2 py-0.5 text-xs">
            <input type="checkbox" className="mt-0.5 size-4" checked={selected.includes(change.id)} disabled={!change.inDossier} onChange={() => toggle(change.id)} />
            <span>
              {change.description} <span className="text-ink-muted">· {change.typeLabel} · {change.eventDate}{change.inDossier ? "" : " · no stored evidence, cannot be stated as fact"}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="block text-xs font-medium text-ink">
        Why it matters to us (your interpretation; it is labelled as yours in the summary)
        <textarea className="mt-1 w-full rounded border border-line bg-surface p-2 text-sm font-normal" rows={3} maxLength={2000} value={why} onChange={(event) => { setStatus(null); setWhy(event.target.value); }} placeholder="For example: this overlaps our integration roadmap, so sales will hear about it first." />
      </label>
      <label className="block text-xs font-medium text-ink">
        Summary to copy
        <textarea readOnly aria-label="Summary to copy" className="mt-1 w-full rounded border border-line bg-subtle p-2 font-mono text-xs font-normal" rows={Math.min(14, draft.text.split("\n").length + 1)} value={draft.text} />
      </label>
      {draft.warnings.length && !status ? <p className="text-xs text-ink-muted">{draft.warnings.join(" ")}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="rounded border border-line px-3 py-1.5 text-sm hover:bg-subtle disabled:opacity-50" disabled={!draft.included} onClick={() => void copy()}>Copy summary</button>
        <p role="status" aria-live="polite" className={`text-xs ${status?.tone === "error" ? "text-danger" : "text-ink-muted"}`}>{status?.text ?? ""}</p>
      </div>
    </div>
    </details>
  );
}
