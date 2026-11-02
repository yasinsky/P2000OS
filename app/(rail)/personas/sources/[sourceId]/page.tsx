import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getPersonaRepository } from "@/lib/personas/server";
export const metadata = { title: "Persona source" };
export const dynamic = "force-dynamic";
export default async function PersonaSourcePage({ params }: { params: Promise<{ sourceId: string }> }) {
  const repo = getPersonaRepository(); const source = await repo.source((await params).sourceId); if (!source) notFound();
  const personas = await repo.list();
  return <div className="page-stack persona-page"><Link prefetch={false} href="/personas/sources" className="text-link">← Source library</Link><PageHeader eyebrow={source.sourceType.replaceAll("_", " ")} title={source.title} description={source.sourceFile} />
    <section className="panel persona-knowledge"><h2>Use this source to update a persona</h2><p>Select the buyer, quote the relevant passage, then review the proposed insight.</p><div className="badge-row">{personas.map((p) => <Link prefetch={false} key={p.id} className="button secondary" href={`/personas/${p.id}?source=${source.id}`}>{p.title} ↗</Link>)}</div></section>
    <section className="panel persona-knowledge"><h2>Preserved source text</h2><p>Imported {source.processedAt}. Text conversion from the prototype; original PDF layout is not reproduced.</p><pre className="persona-source-text">{source.content}</pre></section>
  </div>;
}
