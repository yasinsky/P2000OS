import { PageHeader } from "@/components/ui";
import { PersonaLayer } from "@/components/persona-layer";
import { getPersonaRepository } from "@/lib/personas/server";
export const metadata = { title: "Customer Journey · Persona layer" };
export const dynamic = "force-dynamic";
export default async function CustomerJourneyPage({ searchParams }: { searchParams: Promise<{ persona?: string }> }) {
  const [personas, query] = await Promise.all([getPersonaRepository().list(), searchParams]);
  return <div className="page-stack persona-page"><PageHeader eyebrow="PMM OS · Customer Journey / Persona layer" title="Connect the buyer to the journey" description="Understand who is involved at each stage, what matters to them, and where your knowledge needs to grow. This first layer maps the buying committee; touchpoint authoring comes later." /><PersonaLayer personas={personas} mode="journey" initialId={query.persona} /></div>;
}
