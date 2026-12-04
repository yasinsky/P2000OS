import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { PersonaLayer } from "@/components/persona-layer";
import { getPersonaRepository } from "@/lib/personas/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { buildPersonaPrefill, suggestPersonas } from "@/lib/personas/signal-prefill";
export const metadata = { title: "Persona lens · Market dossier" };
export const dynamic = "force-dynamic";
export default async function MarketPersonasPage({ searchParams }: { searchParams: Promise<{ persona?: string; evidence?: string; signal?: string }> }) {
  const [personas, query] = await Promise.all([getPersonaRepository().list(), searchParams]);
  if (query.evidence && !await getCiRepository().getEvidence(query.evidence)) notFound();
  const signal = query.signal ? (await getCiRepository().signals.listSignals({ id: query.signal, limit: 1 }).catch(() => []))[0] : undefined;
  const signalContext = signal && buildPersonaPrefill(signal, query.evidence) ? { id: signal.id, statement: signal.statement, suggested: suggestPersonas(signal, personas) } : undefined;
  return <div className="page-stack persona-page"><PageHeader eyebrow="Market dossier · Persona lens" title="Give every signal buyer context" description="Use buyer priorities, challenges, triggers, and messaging to interpret the market. Open an evidence item and choose “Update a persona” to feed new learning back into this shared layer." /><PersonaLayer personas={personas} mode="signals" initialId={query.persona} evidenceId={query.evidence} signal={signalContext} /></div>;
}
