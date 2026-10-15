import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AddEvidenceForm } from "../../../components/competitive-intelligence-actions";
import { formatCiDate } from "../../../components/competitive-intelligence-ui";
import { formatEmailDate, statusTone } from "../../../components/email-intake-ui";
import { PersonaSelect } from "../../../components/rail/persona-select";
import { StatementsWorkbench } from "../../../components/rail/statements-workbench";
import { Button, Card, PageHeader, Pill, TabLinks, Unavailable, buttonClass, type PillTone } from "../../../components/rail/primitives";
import { getCiRepository } from "../../../lib/competitive-intelligence/repository";
import { CI_EVIDENCE_LIBRARY_TAXONOMY } from "../../../lib/competitive-intelligence/types";
import { resolveView } from "../../../lib/dashboard-format";
import { filterByScope } from "../../../lib/dataset-view";
import { getSupabaseEmailIntakeRepository } from "../../../lib/email-intake/supabase-repository";
import type { EmailIntakeStatus } from "../../../lib/email-intake/types";
import { EXPLORATION_TABS, explorationHref, groupByCompany, parseMinConfidence, type ExplorationTab } from "../../../lib/exploration-view";
import { logFailure } from "../../../lib/monitoring";
import { personaTerms } from "../../../lib/personas/lens";
import { getPersonaRepository } from "../../../lib/personas/server";
import { deriveStatements } from "../../../lib/statements";
import { SCOPE_PARAM, type ScopeCompany } from "../../../lib/scope";

export const metadata: Metadata = { title: "Exploration" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const tabLabels: Record<ExplorationTab, string> = { statements: "Statements", evidence: "Evidence", email: "Email sources" };
const emailStatuses = new Set<EmailIntakeStatus>(["processed", "needs_review", "quarantined", "duplicate", "failed"]);
const inputClass = "h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink placeholder:text-ink-muted";

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function safe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    logFailure("page", `exploration.${name}`, error);
    return null;
  }
}

const processingTone = (status: string): PillTone => (status === "completed" ? "success" : status === "unresolved" ? "warning" : "neutral");
const emailTone = (status: EmailIntakeStatus): PillTone => {
  const tone = statusTone(status);
  return tone === "positive" ? "success" : tone;
};

export default async function ExplorationPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab = resolveView(EXPLORATION_TABS, params.tab);
  const scope = single(params.scope);
  const personas = tab === "statements"
    ? (await safe("personas", () => getPersonaRepository().list())) ?? []
    : [];
  const persona = personas.find((item) => item.id === single(params.persona)) ?? null;
  return (
    <>
      <PageHeader
        title="Exploration"
        description="Search the preserved evidence, with every result traceable to its original source."
        actions={tab === "statements" ? <Suspense fallback={null}><PersonaSelect personas={personas.map((item) => ({ id: item.id, title: item.title }))} /></Suspense> : undefined}
      />
      <TabLinks label="Exploration sources" tabs={EXPLORATION_TABS.map((id) => ({ href: explorationHref({ tab: id, scope, persona: persona?.id }), label: tabLabels[id], active: id === tab }))} />
      <div className="mt-6 space-y-6">
        {tab === "statements" ? <StatementsTab scope={scope} lens={persona ? { title: persona.title, terms: personaTerms(persona) } : null} /> : null}
        {tab === "evidence" ? <EvidenceTab params={params} scope={scope} /> : null}
        {tab === "email" ? <EmailTab params={params} scope={scope} /> : null}
      </div>
    </>
  );
}

async function StatementsTab({ scope, lens }: { scope: string | undefined; lens: { title: string; terms: string[] } | null }) {
  const repository = getCiRepository();
  const [sources, companies] = await Promise.all([
    safe("statement_sources", () => repository.listStatementSources({ limit: 60 })),
    safe("statement_companies", () => repository.listCompanies()),
  ]);
  if (!sources || !companies) return <Unavailable what="Statements" />;
  const scopeCompanies: ScopeCompany[] = companies.map((company) => ({ id: company.id, name: company.name, self: company.isSelf }));
  const visible = filterByScope(sources, (source) => source.companyId, scope, scopeCompanies);
  const statements = deriveStatements(visible);
  const withStatements = new Set(statements.map((statement) => statement.evidenceId));
  return (
    <StatementsWorkbench
      sources={visible.filter((source) => withStatements.has(source.id)).map((source) => ({ id: source.id, title: source.title, companyId: source.companyId, companyName: source.companyName }))}
      statements={statements}
      companies={scopeCompanies}
      lens={lens}
    />
  );
}

async function EvidenceTab({ params, scope }: { params: Record<string, string | string[] | undefined>; scope: string | undefined }) {
  const q = single(params.q)?.trim() || undefined;
  const category = single(params.category) || undefined;
  const showArchived = single(params.showArchived) === "1";
  const repository = getCiRepository();
  const [evidence, companies] = await Promise.all([
    safe("evidence", () => repository.listEvidence({ query: q, category, limit: 100, includeArchived: showArchived })),
    safe("companies", () => repository.listCompanies({ includeArchived: showArchived })),
  ]);
  if (!evidence || !companies) return <Unavailable what="The evidence library" />;
  const scopeCompanies: ScopeCompany[] = companies.map((company) => ({ id: company.id, name: company.name }));
  const visible = filterByScope(evidence, (item) => item.companyId, scope, scopeCompanies);
  const groups = groupByCompany(visible);
  const base = { tab: "evidence" as const, q, showArchived, scope };
  return (
    <>
      <Card title="Search and filter">
        <form method="get" className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="evidence" />
          {scope ? <input type="hidden" name={SCOPE_PARAM} value={scope} /> : null}
          {category ? <input type="hidden" name="category" value={category} /> : null}
          <input name="q" defaultValue={q} placeholder="Search titles and normalized text" aria-label="Search evidence" className={`${inputClass} min-w-64 flex-1`} />
          <label className="flex items-center gap-2 text-sm text-ink-muted"><input type="checkbox" name="showArchived" value="1" defaultChecked={showArchived} />Show archived</label>
          <Button type="submit">Search</Button>
        </form>
        <nav aria-label="Evidence category" className="mt-3 flex flex-wrap gap-1.5">
          {[["", "All"], ...CI_EVIDENCE_LIBRARY_TAXONOMY].map(([slug, label]) => (
            <Link
              key={slug || "all"}
              href={explorationHref({ ...base, category: slug || undefined })}
              aria-current={(category ?? "") === slug ? "true" : undefined}
              className={`rounded-full px-3 py-1 text-xs ${(category ?? "") === slug ? "bg-brand-tint font-medium text-brand-ink" : "bg-subtle text-ink-muted hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="mt-3 text-xs text-ink-muted">{visible.length} matching evidence version{visible.length === 1 ? "" : "s"}. Every captured version keeps its original, normalized derivative, hashes and retrieval history.</p>
      </Card>
      {groups.length ? groups.map((group) => (
        <Card key={group.companyId} title={`${group.companyName} · ${group.rows.length} version${group.rows.length === 1 ? "" : "s"}`} actions={group.rows[0].companyStatus === "archived" ? <Pill>Archived · read-only</Pill> : undefined}>
          <ul className="divide-y divide-line">
            {group.rows.map((item) => (
              <li key={item.id}>
                <Link href={`/competitive-intelligence/evidence/${item.id}`} className="flex flex-wrap items-start justify-between gap-3 py-3 hover:bg-subtle">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{item.title}</p>
                    <p className="text-xs text-ink-muted">Version {item.versionNumber} · {formatCiDate(item.publishedAt ?? item.retrievedAt)}{item.duplicateOfId ? " · exact duplicate linked" : ""}</p>
                    {item.categories.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{item.categories.slice(0, 4).map((name) => <Pill key={name}>{name}</Pill>)}</div> : null}
                  </div>
                  <Pill tone={processingTone(item.processingStatus)}>{item.processingStatus.replaceAll("_", " ")}</Pill>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )) : (
        <Card><p className="py-6 text-center text-sm text-ink-muted">No evidence matches. Adjust the filters, or submit the first item below.</p></Card>
      )}
      <div id="capture">
        <Card title="Submit plain-text evidence">
          <p className="mb-3 text-sm text-ink-muted">For public content you already have permission to use.</p>
          <AddEvidenceForm companies={companies} />
        </Card>
      </div>
    </>
  );
}

async function EmailTab({ params, scope }: { params: Record<string, string | string[] | undefined>; scope: string | undefined }) {
  const q = single(params.q)?.trim() ?? "";
  const rawStatus = single(params.status) ?? "";
  const status = emailStatuses.has(rawStatus as EmailIntakeStatus) ? (rawStatus as EmailIntakeStatus) : undefined;
  const minConfidenceParam = single(params.minConfidence) ?? "";
  const minConfidence = parseMinConfidence(minConfidenceParam);
  const note = single(params.note) === "1";
  const repository = await safe("email_repository", () => getSupabaseEmailIntakeRepository());
  if (!repository) return <Unavailable what="Email sources" />;
  if (!repository.authenticated) redirect("/email-intake/sign-in");
  const emails = await safe("emails", () => repository.listEmails({ query: q, status, minConfidence, notePresent: note }));
  if (!emails) return <Unavailable what="Email sources" />;
  return (
    <>
      <Card title="Search email evidence">
        <form method="get" className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="email" />
          {scope ? <input type="hidden" name={SCOPE_PARAM} value={scope} /> : null}
          <input name="q" defaultValue={q} placeholder="Search subject, sender, source body, or note" aria-label="Search email evidence" className={`${inputClass} min-w-64 flex-1`} />
          <select name="status" defaultValue={status ?? ""} aria-label="Filter by parsing status" className={inputClass}>
            <option value="">All states</option><option value="processed">Processed</option><option value="needs_review">Needs review</option>
            <option value="duplicate">Duplicate</option><option value="quarantined">Quarantined</option><option value="failed">Failed</option>
          </select>
          <select name="minConfidence" defaultValue={minConfidenceParam} aria-label="Minimum confidence" className={inputClass}>
            <option value="">Any confidence</option><option value="0.9">90%+</option><option value="0.7">70%+</option><option value="0.4">40%+</option>
          </select>
          <label className="flex items-center gap-2 text-sm text-ink-muted"><input type="checkbox" name="note" value="1" defaultChecked={note} />Has note</label>
          <Button type="submit">Search</Button>
        </form>
        <p className="mt-3 text-xs text-ink-muted">{emails.length} matching source{emails.length === 1 ? "" : "s"}. Subject, sender, source body and your notes are searched separately; matching is keyword-based.</p>
      </Card>
      <Card title="Email sources" actions={<Link href="/dataset?tab=email" className={buttonClass("text")}>Open inbox</Link>}>
        {emails.length ? (
          <ul className="divide-y divide-line">
            {emails.map((email) => (
              <li key={email.id}>
                <Link href={`/email-intake/emails/${email.id}`} className="flex flex-wrap items-start justify-between gap-3 py-3 hover:bg-subtle">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{email.subject || email.bodySnippet || "Untitled forwarded email"}</p>
                    <p className="text-xs text-ink-muted">
                      {email.originalSenderName || email.originalSenderEmail || "Sender not identified"} · {formatEmailDate(email.sentAt ?? email.receivedAt)}
                      {email.noteText ? " · has note" : ""}{email.matchedDocumentType ? ` · matched ${email.matchedDocumentType.replaceAll("_", " ")}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={emailTone(email.parsingStatus)}>{email.parsingStatus.replaceAll("_", " ")}</Pill>
                    <Pill>{Math.round(email.overallConfidence * 100)}% confidence</Pill>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-sm text-ink-muted">No email sources match. Adjust the query or filters.</p>}
      </Card>
    </>
  );
}
