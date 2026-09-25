import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { PersonaLayer } from "@/components/persona-layer";
import { getPersonaRepository } from "@/lib/personas/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
export const metadata = { title: "Persona lens · Market Signals" };
export const dynamic = "force-dynamic";
export default async function MarketPersonasPage({ searchParams }: { searchParams: Promise<{ persona?: string; evidence?: string }> }) {
  const [personas, query] = await Promise.all([getPersonaRepository().list(), searchParams]);
  if (query.evidence && !await getCiRepository().getEvidence(query.evidence)) notFound();
  return <div className="page-stack persona-page"><PageHeader eyebrow="Market Signals · Persona lens" title="Give every signal buyer context" description="Use buyer priorities, challenges, triggers, and messaging to interpret the market. Open an evidence item and choose “Update a persona” to feed new learning back into this shared layer." /><PersonaLayer personas={personas} mode="signals" initialId={query.persona} evidenceId={query.evidence} /></div>;
}
