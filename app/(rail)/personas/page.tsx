import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { PersonaLibrary } from "@/components/persona-library";
import { getPersonaRepository } from "@/lib/personas/server";
import { personaWork, sharedKnowledge } from "@/lib/personas/knowledge";
export const metadata = { title: "Personas" };
export const dynamic = "force-dynamic";
export default async function PersonasPage() {
  const personas = await getPersonaRepository().list({ includeArchived: true });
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
    <PersonaLibrary personas={personas} />
    <p className="persona-footnote">Starting point: the June 2026 Personas prototype. Baseline descriptions and journey mappings are research context; uncertain claims remain visible for validation.</p>
  </div>;
}
