"use client";

import { usePathname, useRouter } from "next/navigation";

export const PERSONA_PARAM = "persona";

export function PersonaSelect({ personas, selectedId = "" }: { personas: { id: string; title: string }[]; selectedId?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const requested = selectedId;
  const unavailable = Boolean(requested) && !personas.some((persona) => persona.id === requested);
  if (!personas.length && !requested) return null;
  function change(value: string) {
    const params = new URLSearchParams(window.location.search);
    if (value) params.set(PERSONA_PARAM, value);
    else params.delete(PERSONA_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }
  return (
    <div className="w-64 min-w-0 max-w-full text-sm text-ink-muted">
      <label className="flex min-w-0 flex-wrap items-center gap-2">
        Persona lens
        <select
          value={requested}
          onChange={(event) => change(event.target.value)}
          aria-describedby="persona-lens-effect"
          aria-label="Persona lens"
          className="h-9 min-w-0 max-w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
        >
          <option value="">No persona</option>
          {unavailable ? <option value={requested}>Unavailable persona · lens not applied</option> : null}
          {personas.map((persona) => <option key={persona.id} value={persona.id}>{persona.title}</option>)}
        </select>
      </label>
      <p id="persona-lens-effect" className="mt-1 max-w-sm text-xs">{pathname === "/context" ? "Reweights Thinking points using persona terms; does not filter Signals, Timeline or the map." : "Sorts Statements on this page by persona-term matches; does not filter accepted Signals by persona."}</p>
      {unavailable ? <p role="status" className="mt-1 text-xs">The requested persona is unavailable or archived. No persona lens is applied; choose an active persona or No persona.</p> : null}
    </div>
  );
}
