"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { matchesPersona, pendingDecisionLabel, personaWork, sharedKnowledge, validationClaimLabel } from "@/lib/personas/knowledge";
import type { Persona } from "@/lib/personas/types";
import { personaAvatar } from "@/lib/personas/avatar";
import { isBaselinePersonaId } from "@/lib/personas/origin";
import { Badge } from "./ui";
import { PersonaDefinitionFields } from "./persona-definition-fields";

export function PersonaLibrary({ personas }: { personas: Persona[] }) {
  const [query, setQuery] = useState(""); const params = useSearchParams();
  const filter = params.get("queue") ?? "all";
  const [creating, setCreating] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const router = useRouter();
  const visible = personas.filter((p) => {
    const work = personaWork(p);
    return matchesPersona(p, query) && (filter === "archived" ? Boolean(p.archivedAt) : !p.archivedAt &&
      (filter === "decisions" ? work.decisions.length > 0 : filter === "validation" ? work.validation.length > 0 : filter === "hypothesis" ? p.hypothesis : true));
  });
  return <>
    <div className="persona-toolbar">
      <label className="persona-search">Search personas<input type="search" placeholder="Search roles, needs, knowledge, ICP…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <label>Show<select value={filter} onChange={(e) => { const next = new URLSearchParams(params.toString()); if (e.target.value === "all") next.delete("queue"); else next.set("queue", e.target.value); router.replace(`/personas${next.size ? `?${next}` : ""}`); }}><option value="all">Active personas</option><option value="decisions">Pending decisions</option><option value="validation">Claims needing validation</option><option value="hypothesis">Hypotheses</option><option value="archived">Archived personas</option></select></label>
      <button className="button secondary" onClick={() => setCreating(!creating)} aria-expanded={creating}>{creating ? "Close form" : "Quick hypothesis"}</button>
      <Link prefetch={false} className="button primary" href="/personas/new">+ New persona</Link>
    </div>
    {creating && <form className="panel persona-form" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError("");
      try {
        const response = await fetch("/api/v1/personas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error);
        router.push(`/personas/${data.persona.id}`);
      } catch (error) { setError(error instanceof Error ? error.message : "Could not save persona."); } finally { setBusy(false); }
    }}><h2>Add a quick hypothesis</h2><p>A persona with no evidence yet. To build one from documents, use <Link prefetch={false} className="text-link" href="/personas/new">New persona</Link>.</p>
      <PersonaDefinitionFields />
      <p>Correct an existing persona rather than creating a duplicate. Intentional variants may share a name; use a distinct segment or summary to explain the difference. Profiles are never automatically merged.</p>
      {error && <p role="alert" className="persona-error">{error}</p>}<button disabled={busy} className="button primary">{busy ? "Saving…" : "Create persona"}</button>
    </form>}
    <div className="persona-card-grid">{visible.map((p) => {
      const shared = sharedKnowledge(p); const work = personaWork(p);
      return <article className="persona-card" key={p.id}>
        <div className="persona-card-top"><span className="persona-avatar persona-avatar-face" aria-hidden="true">{personaAvatar(p)}</span><div className="badge-row">{p.kind === "user" && <Badge>End user</Badge>}<Badge tone={p.hypothesis ? "warning" : "info"}>{p.hypothesis ? "Hypothesis" : isBaselinePersonaId(p.id) ? "Imported baseline" : "Evidence-backed"}</Badge></div></div>
        <p className="eyebrow">{p.roleGroup}</p><h2><Link prefetch={false} className="inline-flex min-h-6 items-center" href={`/personas/${p.id}`}>{p.title}</Link></h2><p className="persona-summary">{p.summary}</p>
        <div className="badge-row">{p.roleInBuyingProcess.map((r) => <Badge key={r}>{r}</Badge>)}</div>
        <div className="persona-card-focus"><small>Primary challenge</small><p>{p.primaryPainPoint || "Add evidence to understand this buyer’s challenges."}</p></div>
        {p.archivedAt ? <p>Archived · retained for reference, excluded from active lenses and work totals.</p> : <div className="persona-card-meta"><span>{shared.knowledge.length} usable insights</span><Link prefetch={false} href={`/personas/${p.id}?queue=decisions#persona-decisions`}>{pendingDecisionLabel(work.decisions.length)}</Link><Link prefetch={false} href={`/personas/${p.id}?queue=validation#persona-knowledge`}>{validationClaimLabel(work.validation.length)}</Link></div>}
        <div className="persona-card-footer"><span>{p.icp.companyCharacteristics.region || "Region to validate"}</span><Link prefetch={false} href={`/personas/${p.id}`}>Explore persona ↗</Link></div>
      </article>;
    })}</div>
    {!visible.length && personas.length > 0 && <div className="empty-state"><strong>No personas match</strong><p>Try another search or change Show. Create a persona only for a distinct buyer profile.</p></div>}
  </>;
}
