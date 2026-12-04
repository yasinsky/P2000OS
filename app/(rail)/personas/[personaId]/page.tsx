import { notFound } from "next/navigation";
import { PersonaDetail, type AttachedPersonaEvidence } from "@/components/persona-detail";
import { getPersonaRepository } from "@/lib/personas/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { buildPersonaPrefill, type PersonaPrefill } from "@/lib/personas/signal-prefill";
export const metadata = { title: "Persona knowledge" };
export const dynamic = "force-dynamic";
export default async function PersonaPage({ params, searchParams }: { params: Promise<{ personaId: string }>; searchParams: Promise<{ source?: string; evidence?: string; queue?: string; saved?: string; signal?: string }> }) {
  const [{ personaId }, query] = await Promise.all([params, searchParams]);
  const repository = getPersonaRepository(); const persona = await repository.get(personaId);
  if (!persona) notFound();
  let attached: AttachedPersonaEvidence | undefined;
  if (query.source) { const source = await repository.source(query.source); if (!source) notFound(); attached = { sourceId: source.id, title: source.title, content: source.content }; }
  else if (query.evidence) { const evidence = await getCiRepository().getEvidence(query.evidence); if (!evidence) notFound(); attached = { evidenceId: evidence.id, title: evidence.title, content: evidence.normalizedContent }; }
  // A signal that hints at this buyer opens the form already filled in; the person edits it before saving.
  let prefill: PersonaPrefill | undefined;
  if (query.signal && attached?.evidenceId) {
    const signal = (await getCiRepository().signals.listSignals({ id: query.signal, limit: 1 }).catch(() => []))[0];
    const built = signal ? buildPersonaPrefill(signal, attached.evidenceId) : null;
    // Only a quote from the evidence the form is attached to can be saved; another citation would be rejected.
    prefill = built && built.evidenceId === attached.evidenceId ? built : undefined;
  }
  return <PersonaDetail key={`${persona.id}:${persona.revision}:${query.source ?? query.evidence ?? ""}:${query.signal ?? ""}:${query.queue ?? ""}`} initialPersona={persona} attached={attached} prefill={prefill} savedProposalId={query.saved && query.saved.length <= 100 ? query.saved : undefined} />;
}
