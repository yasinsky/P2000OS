"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./primitives";
import { describeGradeCode, explainGrade, parseGrade } from "../../lib/competitive-intelligence/grade-text";

const GRADES = ["A", "B", "C", "D", "E"].flatMap((letter) => [1, 2, 3, 4].map((digit) => `${letter}${digit}`));
const STATES: Array<[string, string]> = [
  ["monitor", "Monitored"],
  ["collect_once", "Collect once"],
  ["ignore", "Ignored"],
  ["needs_manual_access", "Needs manual access"],
  ["blocked", "Blocked"],
];
const STATE_HINTS: Record<string, string> = {
  monitor: "Captured whenever you run a capture.",
  collect_once: "Captured one time, then left alone.",
  ignore: "Never captured; stays listed so it is not rediscovered.",
  needs_manual_access: "The site needs a login or blocks automated access; add pages by hand.",
  blocked: "Capture is paused, for example because the page looks like another organisation.",
};
const hintClass = "text-ink-muted";
const gradeHint = (code: string) => { const grade = parseGrade(code); return grade ? explainGrade(grade) : ""; };
const fieldClass = "h-8 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink";

// Inline register edit: grade override (recorded as a feedback decision by the API),
// monitoring state and the "why this source matters" note.
export function SourceRegisterEditor({ sourceId, defaultCode, override, monitoringState, cadenceHours, note }: {
  sourceId: string;
  defaultCode: string;
  override: string | null;
  monitoringState: string;
  cadenceHours: number | null;
  note: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [grade, setGrade] = useState(override ?? "");
  const [state, setState] = useState(monitoringState);
  const [days, setDays] = useState(cadenceHours ? String(Math.round(cadenceHours / 24)) : "");
  const [text, setText] = useState(note ?? "");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <Button variant="text" className="h-7 px-2 text-xs" onClick={() => setOpen(true)}>Edit</Button>;
  async function save() {
    setPending(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { monitoringState: state, registerNote: text };
      const currentDays = cadenceHours ? Math.round(cadenceHours / 24) : null;
      const nextDays = days.trim() ? Number(days) : null;
      if (nextDays !== null && nextDays !== currentDays) body.cadenceHours = nextDays * 24;
      if ((grade || null) !== override) {
        body.gradeOverride = grade || null;
        if (reason.trim()) body.reason = reason.trim();
      }
      const response = await fetch(`/api/v1/competitive-intelligence/sources/${encodeURIComponent(sourceId)}/register`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? "Could not save the register entry.");
      setOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the register entry.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-2 grid gap-2 rounded-lg border border-line p-2 text-xs">
      <label className="grid gap-1">
        <span className="text-ink-muted">Grade</span>
        <select className={fieldClass} value={grade} onChange={(event) => setGrade(event.target.value)}>
          <option value="">Default ({defaultCode})</option>
          {GRADES.map((code) => <option key={code} value={code}>{code} · {describeGradeCode(code)}</option>)}
        </select>
        <span className={hintClass}>{grade ? gradeHint(grade) : `Default ${defaultCode}: ${gradeHint(defaultCode)}`}</span>
      </label>
      {(grade || null) !== override ? (
        <label className="grid gap-1">
          <span className="text-ink-muted">Why (recorded with the override)</span>
          <input className={fieldClass} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="e.g. analyst report, verified against the API" />
        </label>
      ) : null}
      <label className="grid gap-1">
        <span className="text-ink-muted">Monitoring</span>
        <select className={fieldClass} value={state} onChange={(event) => setState(event.target.value)}>
          {STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <span className={hintClass}>{STATE_HINTS[state]}</span>
      </label>
      {cadenceHours ? (
        <label className="grid gap-1">
          <span className="text-ink-muted">Scan every (days)</span>
          <input className={fieldClass} type="number" min={1} max={30} step={1} value={days} onChange={(event) => setDays(event.target.value)} />
          <span className={hintClass}>Currently every {Math.round(cadenceHours / 24)} days. Setting it here keeps it as you set it; 1 to 30 days.</span>
        </label>
      ) : null}
      <label className="grid gap-1">
        <span className="text-ink-muted">Why this source matters</span>
        <textarea className="min-h-16 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm text-ink" value={text} maxLength={500} onChange={(event) => setText(event.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="h-8 px-3 text-xs" disabled={pending} onClick={() => void save()}>{pending ? "Saving…" : "Save"}</Button>
        <Button variant="outlined" className="h-8 px-3 text-xs" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
        {error ? <span role="status" className="text-danger">{error}</span> : null}
      </div>
    </div>
  );
}
