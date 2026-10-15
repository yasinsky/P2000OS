"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export const PERSONA_PARAM = "persona";

// A global-feeling lens: choosing a persona re-weights and highlights what the
// page shows for that buyer. It lives in the URL so a view can be shared as-is.
export function PersonaSelect({ personas }: { personas: { id: string; title: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (!personas.length) return null;
  function change(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(PERSONA_PARAM, value);
    else params.delete(PERSONA_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }
  return (
    <label className="flex items-center gap-2 text-sm text-ink-muted">
      Persona lens
      <select
        value={searchParams.get(PERSONA_PARAM) ?? ""}
        onChange={(event) => change(event.target.value)}
        className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
      >
        <option value="">No persona</option>
        {personas.map((persona) => <option key={persona.id} value={persona.id}>{persona.title}</option>)}
      </select>
    </label>
  );
}
