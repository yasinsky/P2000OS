import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { PersonaLibrary } from "@/components/persona-library";
import { getPersonaRepository } from "@/lib/personas/server";
import { sharedKnowledge } from "@/lib/personas/knowledge";
export const metadata = { title: "Personas" };
export const dynamic = "force-dynamic";
export default async function PersonasPage() {
  const personas = await getPersonaRepository().list();
  return <div className="page-stack persona-page">
    <PageHeader eyebrow="PMM OS · Personas" title="Know the people behind the decision" description="A living, evidence-backed view of your buyers. Capture what you learn, review what changes, and put shared knowledge to work." actions={<Link className="button secondary" href="/personas/sources">Source library ↗</Link>} />
    <div className="persona-overview"><div><strong>{personas.length.toString().padStart(2, "0")}</strong><span>Buyer personas</span></div><div><strong>{personas.reduce((n, p) => n + sharedKnowledge(p).knowledge.length, 0)}</strong><span>Source-backed insights</span></div><div><strong>{personas.reduce((n, p) => n + p.proposals.filter((u) => u.status === "pending").length, 0)}</strong><span>Proposed updates</span></div><div className="persona-connected"><span>Shared knowledge powers</span><Link href="/context?tab=journey">Customer Journey ↗</Link><Link href="/competitive-intelligence/personas">Persona lens ↗</Link></div></div>
    <PersonaLibrary personas={personas} />
    <p className="persona-footnote">Starting point: the June 2026 Personas prototype. Baseline descriptions and journey mappings are research context; uncertain claims remain visible for validation.</p>
  </div>;
}
