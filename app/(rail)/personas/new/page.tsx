import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { PersonaWizard } from "@/components/persona-wizard";
import { providerKey } from "@/lib/credentials/runtime";
import { personaAvatar } from "@/lib/personas/avatar";
import { getPersonaRepository } from "@/lib/personas/server";
import { WIZARD_STEPS } from "@/lib/personas/wizard";
export const metadata = { title: "New persona" };
export const dynamic = "force-dynamic";
export default async function NewPersonaPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const query = await searchParams; const repository = getPersonaRepository();
  const [personas, drafts] = await Promise.all([repository.list(), repository.drafts()]);
  const draft = query.draft ? drafts.find((candidate) => candidate.id === query.draft) ?? null : null;
  const others = drafts.filter((candidate) => candidate.id !== draft?.id);
  const aiReady = Boolean(providerKey("openai") || providerKey("anthropic") || providerKey("google"));
  return <div className="page-stack persona-page">
    <div className="back-row"><Link prefetch={false} href="/personas">← All personas</Link></div>
    <PageHeader eyebrow="Personas · New" title={draft ? `Building ${draft.frame.title}` : "Build a persona from evidence"} description="Collect documents about the role, let AI propose sourced claims, and keep only what you accept. Your personas and documents stay in your workspace." />
    {query.draft && !draft && <p role="alert" className="persona-error">That draft no longer exists. Start a new persona below.</p>}
    {!draft && others.length > 0 && <section className="panel persona-form"><h2>Continue a draft</h2>
      <ul className="persona-wizard-drafts">{others.map((item) => <li key={item.id}><Link prefetch={false} href={`/personas/new?draft=${item.id}`}>{item.frame.title}</Link><span>{item.sources.length} document{item.sources.length === 1 ? "" : "s"} · at “{WIZARD_STEPS.find(([id]) => id === item.step)?.[1]}” · updated {new Date(item.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</span></li>)}</ul>
    </section>}
    <PersonaWizard key={draft?.id ?? "new"} initialDraft={draft} takenAvatars={personas.map(personaAvatar)} aiReady={aiReady} />
  </div>;
}
