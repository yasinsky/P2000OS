import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { PersonaLibrary } from "@/components/persona-library";
import { getPersonaRepository } from "@/lib/personas/server";
import { personaWork, sharedKnowledge } from "@/lib/personas/knowledge";
import { isBaselinePersonaId } from "@/lib/personas/origin";
export const metadata = { title: "Personas" };
export const dynamic = "force-dynamic";
export default async function PersonasPage() {
  const repository = getPersonaRepository();
  const [personas, drafts] = await Promise.all([repository.list({ includeArchived: true }), repository.drafts().catch(() => [])]);
  const active = personas.filter((persona) => !persona.archivedAt);
  return <div className="page-stack persona-page">
    <PageHeader eyebrow="PMM OS · Personas" title="Know the people behind the decision" description="A living, evidence-backed view of your buyers. Capture what you learn, review what changes, and put shared knowledge to work." actions={<Link prefetch={false} className="button secondary" href="/personas/sources">Source library ↗</Link>} />
    <div className="persona-overview">
      <div><strong>{active.length.toString().padStart(2, "0")}</strong><span>Active personas</span></div>
      <div><strong>{active.reduce((n, p) => n + sharedKnowledge(p).knowledge.length, 0)}</strong><span>Source-backed insights</span></div>
      <div><strong>{active.reduce((n, p) => n + personaWork(p).decisions.length, 0)}</strong><Link prefetch={false} href="/personas?queue=decisions">Pending decisions</Link></div>
      <div><strong>{active.reduce((n, p) => n + personaWork(p).validation.length, 0)}</strong><Link prefetch={false} href="/personas?queue=validation">Claims needing validation</Link></div>
      <div className="persona-connected"><span>Shared knowledge powers</span><Link prefetch={false} href="/customer-journey">Customer Journey ↗</Link><Link prefetch={false} href="/competitive-intelligence/personas">Persona lens ↗</Link></div>
    </div>
    {drafts.length > 0 && <section className="panel persona-form"><h2>Drafts in progress</h2><ul className="persona-wizard-drafts">{drafts.map((draft) => <li key={draft.id}><Link prefetch={false} href={`/personas/new?draft=${draft.id}`}>{draft.frame.title}</Link><span>{draft.sources.length} document{draft.sources.length === 1 ? "" : "s"} · {draft.claims.length} proposed claim{draft.claims.length === 1 ? "" : "s"}</span></li>)}</ul></section>}
    {personas.length === 0 ? <section className="panel persona-empty">
      <h2>No personas yet</h2>
      <p>Build your first persona from real documents about the role. Your personas and the documents behind them stay in your workspace.</p>
      <ol><li>Name the role and your ideal customer segment.</li><li>Add CVs, job descriptions and public company reports.</li><li>Let AI propose sourced claims, then accept only what holds up.</li></ol>
      <Link prefetch={false} className="button primary" href="/personas/new">Build your first persona</Link>
    </section> : <PersonaLibrary personas={personas} />}
    {personas.some((persona) => isBaselinePersonaId(persona.id)) && <p className="persona-footnote">Starting point: the June 2026 Personas prototype. Baseline descriptions and journey mappings are research context; uncertain claims remain visible for validation.</p>}
  </div>;
}
