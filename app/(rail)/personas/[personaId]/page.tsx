import { notFound } from "next/navigation";
import { PersonaDetail, type AttachedPersonaEvidence } from "@/components/persona-detail";
import { getPersonaRepository } from "@/lib/personas/server";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
export const metadata = { title: "Persona knowledge" };
export const dynamic = "force-dynamic";
export default async function PersonaPage({ params, searchParams }: { params: Promise<{ personaId: string }>; searchParams: Promise<{ source?: string; evidence?: string; queue?: string; saved?: string }> }) {
  const [{ personaId }, query] = await Promise.all([params, searchParams]);
  const repository = getPersonaRepository(); const persona = await repository.get(personaId);
  if (!persona) notFound();
  let attached: AttachedPersonaEvidence | undefined;
  if (query.source) { const source = await repository.source(query.source); if (!source) notFound(); attached = { sourceId: source.id, title: source.title, content: source.content }; }
  else if (query.evidence) { const evidence = await getCiRepository().getEvidence(query.evidence); if (!evidence) notFound(); attached = { evidenceId: evidence.id, title: evidence.title, content: evidence.normalizedContent }; }
  return <PersonaDetail key={`${persona.id}:${persona.revision}:${query.source ?? query.evidence ?? ""}:${query.queue ?? ""}`} initialPersona={persona} attached={attached} savedProposalId={query.saved && query.saved.length <= 100 ? query.saved : undefined} />;
}
