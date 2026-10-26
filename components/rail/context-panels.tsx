"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { MAX_AXIS_LABEL, MAX_POINT_BODY, MAX_POINT_TITLE, type Axes, type Placement, type ThinkingPoint } from "../../lib/context-manual";
import { companyColor } from "../../lib/scope";
import { Button, Pill } from "./primitives";
import { PositioningPanel, type PositioningMutation } from "./positioning-panel";
import type { PositioningState } from "../../lib/competitive-intelligence/positioning-service";

const ENDPOINT = "/api/v1/competitive-intelligence/context";
const fieldClass = "w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-sm text-ink placeholder:text-ink-muted";

async function post(body: Record<string, unknown>): Promise<string | null> {
  try {
    const response = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return null;
    return ((await response.json()) as { error?: string }).error ?? "Could not save.";
  } catch {
    return "Could not save.";
  }
}

async function decideSuggestion(companyId: string, body: Record<string, unknown>): Promise<string | null> {
  try {
    const response = await fetch(`/api/v1/competitive-intelligence/positioning/companies/${companyId}/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return null;
    return ((await response.json()) as { error?: string }).error ?? "Could not save.";
  } catch {
    return "Could not save.";
  }
}

type MapCompany = { id: string; name: string; isSelf: boolean };
type PositioningMapProps = { companies: MapCompany[]; placements: Placement[]; axes: Axes; mapKey: string; rubricAxes: boolean; suggestions?: Array<Placement & { proposalIds: string[] }> };

export function PositioningWorkspace({ positioning, ...props }: PositioningMapProps & { positioning: PositioningState | null }) {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const mutation: PositioningMutation = {
    busy, locked,
    start: () => { if (locked.current) return false; locked.current = true; setBusy(true); return true; },
    end: () => { locked.current = false; setBusy(false); },
  };
  return <>
    <PositioningMap {...props} mutation={mutation} />
    {positioning ? <PositioningPanel state={positioning} mutation={mutation} /> : <p role="status" className="mt-3 text-xs text-danger">Positioning suggestions unavailable. Reload to retry; manual placements remain separate.</p>}
  </>;
}

/**
 * A person's own positioning map. Click a company, then click the map (or drag a dot)
 * to place it, or enter coordinates. Arrow keys nudge a focused saved dot.
 * Dashed suggestions come from accepted signals and require explicit review.
 */
function PositioningMap({ companies, placements, axes, mapKey, rubricAxes, suggestions = [], mutation }: PositioningMapProps & { mutation: PositioningMutation }) {
  const router = useRouter();
  const mapRef = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState(() => new Map(placements.map((placement) => [placement.companyId, placement])));
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const [labels, setLabels] = useState(axes);
  const [editingAxes, setEditingAxes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const persisted = useRef(new Map(placements.map((placement) => [placement.companyId, placement])));
  const locked = mutation.locked;
  const saving = mutation.busy;
  const [xInput, setXInput] = useState("50");
  const [yInput, setYInput] = useState("50");
  const [confirmReset, setConfirmReset] = useState(false);
  // Suggested positions can be dragged; dropping one records it as the person's own placement.
  const [suggested, setSuggested] = useState(() => new Map<string, { x: number; y: number }>());

  async function adjustSuggestion(companyId: string, x: number, y: number) {
    if (!mutation.start()) return;
    const failure = await decideSuggestion(companyId, { decision: "adjust", x, y, mapKey, proposalIds: suggestions.find((spot) => spot.companyId === companyId)?.proposalIds });
    mutation.end();
    setSuggested(new Map());
    setError(failure);
    if (!failure) router.refresh();
  }

  function selectCompany(companyId: string, selectedPoint?: { x: number; y: number }) {
    const spot = selectedPoint ?? placed.get(companyId) ?? suggestions.find((item) => item.companyId === companyId) ?? { x: 50, y: 50 };
    setSelected(companyId); setXInput(String(spot.x)); setYInput(String(spot.y));
  }

  function pointFor(event: { clientX: number; clientY: number }) {
    const box = mapRef.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return null;
    const x = Math.round(Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100)));
    const y = Math.round(Math.min(100, Math.max(0, (1 - (event.clientY - box.top) / box.height) * 100)));
    return { x, y };
  }

  async function save(companyId: string, x: number, y: number) {
    if (!mutation.start()) return;
    const failure = await post({ action: "place", companyId, x, y, mapKey });
    mutation.end();
    if (!failure) persisted.current = new Map(persisted.current).set(companyId, { companyId, x, y });
    setPlaced(new Map(persisted.current));
    setXInput(String((persisted.current.get(companyId) ?? { x: 50 }).x));
    setYInput(String((persisted.current.get(companyId) ?? { y: 50 }).y));
    setError(failure);
    if (!failure) router.refresh();
  }

  async function remove(companyId: string) {
    if (!mutation.start()) return;
    const failure = await post({ action: "unplace", companyId, mapKey });
    mutation.end();
    if (!failure) { persisted.current.delete(companyId); setPlaced(new Map(persisted.current)); setSelected(null); }
    setError(failure);
    if (!failure) router.refresh();
  }

  function onMapClick(event: ReactPointerEvent<HTMLDivElement>) {
    if (!selected || dragging || locked.current) return;
    const point = pointFor(event);
    if (point) {
      if (suggestions.some((spot) => spot.companyId === selected)) void adjustSuggestion(selected, point.x, point.y);
      else void save(selected, point.x, point.y);
    }
  }

  function onDotMove(event: ReactPointerEvent<HTMLElement>, companyId: string) {
    if (dragging !== companyId || !hasDragged(event)) return;
    const point = pointFor(event);
    if (point) setPlaced((current) => new Map(current).set(companyId, { companyId, ...point }));
  }

  function onDotUp(event: ReactPointerEvent<HTMLElement>, companyId: string) {
    if (dragging !== companyId) return;
    setDragging(null);
    const point = pointFor(event);
    if (point && hasDragged(event)) void save(companyId, point.x, point.y);
    else setPlaced(new Map(persisted.current));
    dragOrigin.current = null;
  }

  function hasDragged(event: { clientX: number; clientY: number }) {
    return dragOrigin.current !== null && Math.hypot(event.clientX - dragOrigin.current.x, event.clientY - dragOrigin.current.y) > 3;
  }

  function nudge(key: string, companyId: string) {
    const current = persisted.current.get(companyId);
    const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, 2], ArrowDown: [0, -2] }[key];
    if (!current || !step) return false;
    void save(companyId, Math.min(100, Math.max(0, current.x + step[0])), Math.min(100, Math.max(0, current.y + step[1])));
    return true;
  }

  async function saveAxes() {
    if (!confirmReset || !mutation.start()) return;
    const failure = await post({ action: "axes", ...labels, mapKey, confirmReset });
    mutation.end();
    setError(failure);
    if (!failure) { setEditingAxes(false); router.refresh(); }
  }

  const unplaced = companies.filter((company) => !placed.has(company.id));
  const selectedName = companies.find((company) => company.id === selected)?.name;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <Pill tone="info">{rubricAxes ? "Rubric-backed axes · your placements" : "Manual axes · no rubric scoring"}</Pill>
        <button type="button" disabled={saving} onClick={() => { setEditingAxes((value) => !value); setLabels(axes); setConfirmReset(false); }} className="text-xs text-brand-ink hover:underline">{editingAxes ? "Cancel" : rubricAxes ? "Use free-form axes" : "Edit axes"}</button>
      </div>
      {editingAxes ? (
        <div className="mb-3 space-y-2">
          <label className="block text-xs text-ink-muted">Horizontal axis<input value={labels.xLabel} maxLength={MAX_AXIS_LABEL} onChange={(event) => setLabels({ ...labels, xLabel: event.target.value })} className={fieldClass} /></label>
          <label className="block text-xs text-ink-muted">Vertical axis<input value={labels.yLabel} maxLength={MAX_AXIS_LABEL} onChange={(event) => setLabels({ ...labels, yLabel: event.target.value })} className={fieldClass} /></label>
          <label className="block text-xs"><input type="checkbox" checked={confirmReset} onChange={(event) => setConfirmReset(event.target.checked)} /> Changing axes clears all company placements and pending suggestions, including outside this scope. Returning to previous axes will not restore them. Free-form axes disable rubric suggestions.</label>
          <Button disabled={saving || !confirmReset || !labels.xLabel.trim() || !labels.yLabel.trim()} onClick={() => void saveAxes()}>Save axes and reset map</Button>
        </div>
      ) : null}
      <div
        ref={mapRef}
        onPointerUp={onMapClick}
        role="application"
        aria-label={`Positioning map: ${axes.yLabel} (vertical) against ${axes.xLabel} (horizontal)`}
        aria-busy={saving}
        className={`relative aspect-square touch-none rounded-lg border border-line bg-subtle ${selected ? "cursor-crosshair" : ""}`}
      >
        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-line-strong" />
        <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-line-strong" />
        <span className="absolute bottom-1 right-2 text-[10px] text-ink-muted">{axes.xLabel}</span>
        <span className="absolute left-2 top-2 text-[10px] text-ink-muted">{axes.yLabel} ↑</span>
        {companies.filter((company) => placed.has(company.id)).map((company) => {
          const spot = placed.get(company.id)!;
          return (
            <button
              key={company.id}
              type="button"
              aria-label={`${company.name}: ${spot.x} across, ${spot.y} up. Drag or use arrow keys to move.`}
              disabled={saving}
              onClick={() => selectCompany(company.id)}
              onPointerDown={(event) => { if (locked.current) return; event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragOrigin.current = { x: event.clientX, y: event.clientY }; setDragging(company.id); selectCompany(company.id); }}
              onPointerMove={(event) => onDotMove(event, company.id)}
              onPointerUp={(event) => { event.stopPropagation(); onDotUp(event, company.id); }}
              onPointerCancel={() => { setDragging(null); dragOrigin.current = null; setPlaced(new Map(persisted.current)); }}
              onKeyDown={(event) => { if (nudge(event.key, company.id)) event.preventDefault(); }}
              className="absolute -translate-x-1/2 translate-y-1/2 cursor-grab text-center focus-visible:outline-2 focus-visible:outline-brand active:cursor-grabbing"
              style={{ left: `${spot.x}%`, bottom: `${spot.y}%` }}
            >
              <span className={`mx-auto block rounded-full ring-2 ring-surface ${company.isSelf ? "size-5" : "size-4"} ${selected === company.id ? "outline-2 outline-offset-2 outline-brand" : ""}`} style={{ background: companyColor(company.id) }} />
              <span className="block whitespace-nowrap text-[11px] font-medium text-ink">{company.name}</span>
            </button>
          );
        })}
        {suggestions.map((spot) => {
          const company = companies.find((item) => item.id === spot.companyId);
          if (!company) return null;
          return (
            <button
              key={`suggested-${spot.companyId}`}
              type="button"
              title={`${company.name}: suggested ${spot.x} across, ${spot.y} up. Drag to save an adjustment, or select to enter coordinates.`}
              aria-label={`${company.name}: suggested position ${spot.x} across, ${spot.y} up`}
              disabled={saving}
              onClick={() => selectCompany(spot.companyId, spot)}
              onPointerDown={(event) => { if (locked.current) return; event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragOrigin.current = { x: event.clientX, y: event.clientY }; setDragging(`s:${spot.companyId}`); }}
              onPointerMove={(event) => { if (dragging === `s:${spot.companyId}` && hasDragged(event)) { const point = pointFor(event); if (point) setSuggested((current) => new Map(current).set(spot.companyId, point)); } }}
              onPointerUp={(event) => { event.stopPropagation(); if (dragging === `s:${spot.companyId}`) { setDragging(null); const point = pointFor(event); if (point && hasDragged(event)) void adjustSuggestion(spot.companyId, point.x, point.y); else setSuggested(new Map()); dragOrigin.current = null; } }}
              onPointerCancel={() => { setDragging(null); dragOrigin.current = null; setSuggested(new Map()); }}
              className="absolute -translate-x-1/2 translate-y-1/2 cursor-grab text-center"
              style={{ left: `${(suggested.get(spot.companyId) ?? spot).x}%`, bottom: `${(suggested.get(spot.companyId) ?? spot).y}%` }}
            >
              <span className="mx-auto block size-4 rounded-full border-2 border-dashed bg-surface" style={{ borderColor: companyColor(company.id) }} />
              <span className="block whitespace-nowrap text-[11px] italic text-ink-muted">{company.name}</span>
            </button>
          );
        })}
        {!placed.size && !suggestions.length ? <p className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-xs text-ink-muted">Pick a company below, then enter coordinates or click here to place it.</p> : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {unplaced.map((company) => (
          <button
            key={company.id}
            type="button"
            aria-pressed={selected === company.id}
            disabled={saving}
            onClick={() => selectCompany(company.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${selected === company.id ? "border-brand bg-brand-tint text-brand-ink" : "border-line-strong text-ink hover:bg-subtle"}`}
          >
            <span aria-hidden="true" className="size-2 rounded-full" style={{ background: companyColor(company.id) }} />{company.name}
          </button>
        ))}
        {selected && placed.has(selected) ? <Button variant="text" disabled={saving} onClick={() => void remove(selected)}>Remove {selectedName}</Button> : null}
      </div>
      {selected ? <form className="mt-3 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        const x = Number(xInput); const y = Number(yInput);
        if (!xInput.trim() || !yInput.trim() || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) { setError("Enter both coordinates from 0 to 100."); return; }
        if (suggestions.some((spot) => spot.companyId === selected)) void adjustSuggestion(selected, Math.round(x), Math.round(y));
        else void save(selected, Math.round(x), Math.round(y));
      }}>
        <p className="text-xs">Place {selectedName}. 0 is left / bottom; 100 is right / top.</p>
        <label className="block text-xs">Horizontal: {axes.xLabel}<input type="number" min="0" max="100" step="1" value={xInput} onChange={(event) => setXInput(event.target.value)} className={fieldClass} /></label>
        <label className="block text-xs">Vertical: {axes.yLabel}<input type="number" min="0" max="100" step="1" value={yInput} onChange={(event) => setYInput(event.target.value)} className={fieldClass} /></label>
        <Button type="submit" disabled={saving}>{saving ? "Saving position…" : suggestions.some((spot) => spot.companyId === selected) ? "Save adjusted suggestion" : "Save position"}</Button>
      </form> : null}
      <p className="mt-2 text-[11px] text-ink-muted">Solid dots are saved placements; dashed dots are suggestions. Drag previews are not saved until released. Failed saves restore the last saved position. Select any company or dot to use coordinate fields; arrow keys nudge saved dots. While a save is pending, further moves are disabled.</p>
      {error ? <p role="status" className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

/** "+ Add" for manual thinking points; each manual point can be edited or deleted. */
export function AddThinkingPoint() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    const failure = await post({ action: "point", title, body });
    setError(failure);
    if (failure) return;
    setOpen(false); setTitle(""); setBody("");
    router.refresh();
  }
  if (!open) return <Button variant="outlined" onClick={() => setOpen(true)}>+ Add</Button>;
  return (
    <div className="absolute inset-x-4 top-14 z-10 space-y-2 rounded-lg bg-surface p-3 shadow-md ring-1 ring-line-strong">
      <input autoFocus value={title} maxLength={MAX_POINT_TITLE} onChange={(event) => setTitle(event.target.value)} placeholder="Your point" aria-label="Thinking point title" className={fieldClass} />
      <textarea value={body} maxLength={MAX_POINT_BODY} onChange={(event) => setBody(event.target.value)} rows={3} placeholder="Why it matters (optional)" aria-label="Thinking point detail" className={fieldClass} />
      {error ? <p role="status" className="text-xs text-danger">{error}</p> : null}
      <div className="flex justify-end gap-1"><Button variant="text" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!title.trim()} onClick={() => void submit()}>Add</Button></div>
    </div>
  );
}

export function ManualPoint({ point }: { point: ThinkingPoint }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(point.title);
  const [body, setBody] = useState(point.body);
  const [error, setError] = useState<string | null>(null);
  async function run(request: Record<string, unknown>) {
    const failure = await post(request);
    setError(failure);
    if (failure) return;
    setEditing(false);
    router.refresh();
  }
  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className="w-full text-left">
        <p className="flex items-center gap-2 text-sm font-medium text-ink">{point.title}<Pill>Yours</Pill></p>
        <p className="text-sm text-ink-muted">{point.body || <em>Click to edit</em>}</p>
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <input value={title} maxLength={MAX_POINT_TITLE} onChange={(event) => setTitle(event.target.value)} aria-label="Thinking point title" className={fieldClass} />
      <textarea value={body} maxLength={MAX_POINT_BODY} onChange={(event) => setBody(event.target.value)} rows={3} aria-label="Thinking point detail" className={fieldClass} />
      {error ? <p role="status" className="text-xs text-danger">{error}</p> : null}
      <div className="flex justify-end gap-1">
        <Button variant="text" onClick={() => void run({ action: "delete-point", id: point.id })}>Delete</Button>
        <Button disabled={!title.trim()} onClick={() => void run({ action: "point", id: point.id, title, body })}>Done</Button>
      </div>
    </div>
  );
}
