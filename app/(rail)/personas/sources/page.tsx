import Link from "next/link";
import { Badge, PageHeader } from "@/components/ui";
import { getPersonaRepository } from "@/lib/personas/server";
export const metadata = { title: "Persona source library" };
export const dynamic = "force-dynamic";
export default async function PersonaSourcesPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string }> }) {
  const query = await searchParams; const sources = await getPersonaRepository().sources();
  const visible = sources.filter((s) => (!query.type || query.type === s.sourceType) && `${s.title} ${s.sourceFile} ${s.content}`.toLowerCase().includes((query.q ?? "").toLowerCase()));
  return <div className="page-stack persona-page"><PageHeader eyebrow="Personas · Evidence" title="The research behind the roles" description="The documents your personas are built from, kept as text. A document in this library is a source to review, not automatic validation of every claim." actions={<Link prefetch={false} href="/personas" className="button secondary">All personas</Link>} />
    <form className="persona-toolbar"><label className="persona-search">Search source documents<input name="q" type="search" defaultValue={query.q} placeholder="Search full text, titles, or filenames…" /></label><label>Source type<select name="type" defaultValue={query.type ?? ""}><option value="">All source types</option><option value="persona_pdf">Persona documents</option><option value="cv">CVs</option><option value="job_description">Job descriptions</option><option value="company_report">Company reports</option><option value="interview_notes">Interview and call notes</option><option value="persona_doc">Persona documents (uploaded)</option></select></label><button className="button primary">Search</button></form>
    <p>{visible.length} of {sources.length} sources</p><div className="persona-source-list">{visible.map((s) => <Link prefetch={false} href={`/personas/sources/${s.id}`} key={s.id} className="panel persona-source-card"><div><Badge>{s.sourceType.replaceAll("_", " ")}</Badge><h2>{s.title}</h2><p>{s.sourceFile}</p><small>{s.region} · Imported {s.processedAt}</small></div><span aria-hidden="true">↗</span></Link>)}</div>{!visible.length && <div className="empty-state">No sources match this search.</div>}
  </div>;
}
