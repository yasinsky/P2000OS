import { WorkingContextLink } from "./working-context-link";
import type { ReactNode } from "react";
import { CopyBriefButton } from "../competitive-intelligence-actions";
import { formatCiDate } from "../competitive-intelligence-ui";
import { DOSSIER_AUDIENCE_LABELS, type DossierCitation, type DossierItem } from "../../lib/competitive-intelligence/dossier-composition";
import type { DossierSummary, StoredDossier, StoredDossierSection } from "../../lib/competitive-intelligence/dossier-repository";
import type { SourceRegisterRow } from "../../lib/competitive-intelligence/source-register";
import { ComposeDossierButton } from "./compose-dossier-button";
import { Card, EmptyState, Pill, buttonClass } from "./primitives";
import { SourceRegisterTable } from "./source-register-table";

type ProseReport = {
  reason?: string | null;
  reusedFromVersion?: number | null;
  sections?: Record<string, { status: string; kept: number; dropped: Array<{ text: string; reason: string }> }>;
  rejectedCitations?: number;
};

const dossierHref = (companyId: string, version?: number) =>
  `/competitive-intelligence/companies/${companyId}?tab=dossier${version ? `&version=${version}` : ""}`;

/** The company page Dossier tab: freshness header, version switcher, section cards. */
export function CompanyDossier({ companyId, companyStatus, dossier, versions, register }: {
  companyId: string;
  companyStatus: "active" | "archived";
  dossier: StoredDossier | null;
  versions: DossierSummary[];
  register: SourceRegisterRow[];
}) {
  const archived = companyStatus === "archived";
  if (!dossier) {
    return (
      <EmptyState
        title="No dossier yet"
        description={archived
          ? "Archived companies are kept read-only and are never composed. Restore the company to compose its first dossier."
          : "A dossier is the base-knowledge answer to who this company is, what the product does and how it works, with a graded source register. Sections only render when their evidence gates pass; everything else is listed as a gap."}
      >
        {archived ? null : <ComposeDossierButton companyId={companyId} label="Compose first dossier" />}
      </EmptyState>
    );
  }
  const report = dossier.proseReport as ProseReport;
  const proseSections = Object.values(report.sections ?? {});
  const kept = proseSections.reduce((sum, entry) => sum + (entry.kept ?? 0), 0);
  const dropped = proseSections.reduce((sum, entry) => sum + (entry.dropped?.length ?? 0), 0);
  const latest = versions[0]?.version ?? dossier.version;
  const ready = dossier.sections.filter((section) => section.readiness === "ready").length;
  const stale = dossier.sections.filter((section) => section.stale).length;
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-medium text-ink">Version {dossier.version}</h2>
              <Pill tone={dossier.status === "active" ? "success" : "neutral"}>{dossier.status === "active" ? "Current" : "Superseded"}</Pill>
              {dossier.compositionMode === "ai_prose" ? <Pill tone="info">Cited AI prose</Pill> : <Pill>Deterministic dossier</Pill>}
              {dossier.noMaterialChange ? <Pill>No material change</Pill> : null}
              {archived ? <Pill tone="warning">Archived · read-only</Pill> : null}
            </div>
            <p className="text-sm text-ink-muted">
              Composed {formatCiDate(dossier.composedAt)} · {ready} of {dossier.sectionCount} sections ready · {stale} stale · {dossier.gapCount} open gap{dossier.gapCount === 1 ? "" : "s"}
            </p>
            <p className="text-xs text-ink-muted">
              {dossier.compositionMode === "ai_prose"
                ? `AI wrote ${kept} sentence group${kept === 1 ? "" : "s"} over accepted material only; each cites stored records.${dropped ? ` ${dropped} group${dropped === 1 ? " was" : "s were"} dropped because a citation was missing, unknown or did not support a number.` : ""}`
                : `Structured lists from accepted material, no AI prose${report.reason ? `: ${report.reason}` : ""}.`}
              {dossier.compositionMode === "ai_prose" && report.reusedFromVersion ? ` Carried over from version ${report.reusedFromVersion}: nothing material changed.` : ""}
              {report.rejectedCitations ? ` ${report.rejectedCitations} citation excerpt${report.rejectedCitations === 1 ? "" : "s"} did not match stored evidence and ${report.rejectedCitations === 1 ? "was" : "were"} left out of the citation set.` : ""}
            </p>
            {archived ? <p className="text-xs text-ink-muted">Archived companies keep every dossier version readable and are never recomposed. Restore the company to compose again.</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CopyBriefButton markdown={dossier.markdown} />
            <a className={buttonClass("outlined")} href={`/api/v1/competitive-intelligence/companies/${companyId}/dossiers/${dossier.version}/download`} download>Download Markdown</a>
            {archived ? null : <ComposeDossierButton companyId={companyId} label="Recompose" />}
          </div>
        </div>
        {versions.length > 1 ? (
          <nav aria-label="Dossier versions" className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
            <span className="text-ink-muted">Versions</span>
            {versions.slice(0, 12).map((version) => (
              <WorkingContextLink prefetch={false}
                key={version.id}
                href={dossierHref(companyId, version.version === latest ? undefined : version.version)}
                aria-current={version.version === dossier.version ? "page" : undefined}
                title={`Composed ${formatCiDate(version.composedAt)}${version.noMaterialChange ? " · no material change" : ""}`}
                className={`rounded-full px-2.5 py-0.5 ${version.version === dossier.version ? "bg-brand text-on-brand" : "bg-subtle text-ink-muted hover:text-ink"}`}
              >
                v{version.version}{version.noMaterialChange ? " ·" : ""}
              </WorkingContextLink>
            ))}
            {versions.length > 12 ? <span className="text-ink-muted">+{versions.length - 12} older</span> : null}
          </nav>
        ) : null}
      </Card>
      {dossier.sections.map((section) => (
        <DossierSectionCard
          key={section.key}
          section={section}
          companyId={companyId}
          register={section.key === "source_register" ? register : null}
          editable={!archived}
          recordedRegister={section.key === "source_register" ? section.items.length : 0}
        />
      ))}
    </div>
  );
}

function freshness(section: StoredDossierSection) {
  if (section.key === "open_gaps") return null;
  if (!section.newestEvidenceAt) return "No dated evidence";
  return `Newest evidence ${formatCiDate(section.newestEvidenceAt)}`;
}

function DossierSectionCard({ section, companyId, register, editable, recordedRegister }: {
  section: StoredDossierSection;
  companyId: string;
  register: SourceRegisterRow[] | null;
  editable: boolean;
  recordedRegister: number;
}) {
  const fresh = freshness(section);
  return (
    <section aria-labelledby={`dossier-${section.key}`} className="rounded-xl bg-surface shadow-sm ring-1 ring-line">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h3 id={`dossier-${section.key}`} className="text-sm font-medium text-ink">{section.position}. {section.title}</h3>
          {section.question ? <p className="text-xs text-ink-muted">{section.question}</p> : null}
          {section.key === "what_is_changing" ? <p className="text-xs"><WorkingContextLink prefetch={false} className="text-brand-ink underline" href={`/context?tab=changes&scope=${encodeURIComponent(companyId)}`}>See every accepted change for a period you choose in Context › Changes</WorkingContextLink></p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {section.audience.map((tag) => <Pill key={tag}>{DOSSIER_AUDIENCE_LABELS[tag]}</Pill>)}
          {section.key === "open_gaps" || section.key === "source_register" ? null : section.readiness === "ready" ? <Pill tone="success">Ready</Pill> : <Pill tone="warning">Not enough evidence</Pill>}
          {section.stale ? <span title={`The newest cited evidence is older than the ${section.windowDays}-day window for this section.`}><Pill tone="warning">Stale</Pill></span> : null}
        </div>
      </header>
      <div className="space-y-3 p-4">
        {fresh ? <p className="text-xs text-ink-muted">{fresh} · window {section.windowDays === 90 ? "90 days" : "12 months"}{section.proseMode === "ai" ? " · cited AI prose" : section.proseMode === "unresolved" ? " · AI prose unavailable, lists only" : ""}</p> : null}
        <SectionBody section={section} register={register} editable={editable} recordedRegister={recordedRegister} />
      </div>
    </section>
  );
}

function SectionBody({ section, register, editable, recordedRegister }: {
  section: StoredDossierSection;
  register: SourceRegisterRow[] | null;
  editable: boolean;
  recordedRegister: number;
}) {
  if (section.key === "open_gaps") {
    return section.gaps.length
      ? <ul className="list-disc space-y-1 pl-5 text-sm text-ink">{section.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
      : <p className="text-sm text-ink-muted">{section.note ?? "No open gaps."}</p>;
  }
  if (section.key === "source_register" && register) {
    return (
      <>
        <p className="text-xs text-ink-muted">The live register. This version recorded {recordedRegister} entr{recordedRegister === 1 ? "y" : "ies"} when it was composed; grade, state and note edits are recorded and appear in the next version.</p>
        <SourceRegisterTable rows={register} editable={editable} />
      </>
    );
  }
  if (section.readiness === "insufficient") {
    return (
      <div className="rounded-lg bg-subtle p-3">
        <p className="text-sm font-medium text-ink">Not enough evidence yet. This section renders once these are met:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-muted">{section.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
      </div>
    );
  }
  return (
    <>
      {section.note ? <p className="text-xs italic text-ink-muted">{section.note}</p> : null}
      {section.prose.map((group, index) => (
        <p key={index} className="text-sm text-ink">
          {group.text} <Citations refs={group.citations} citations={section.citations} />
        </p>
      ))}
      {section.items.length ? (
        <ul className="divide-y divide-line">
          {section.items.map((item, index) => <ItemRow key={`${item.refs[0]}-${index}`} item={item} citations={section.citations} />)}
        </ul>
      ) : <p className="text-sm text-ink-muted">Nothing recorded yet.</p>}
    </>
  );
}

function ItemRow({ item, citations }: { item: DossierItem; citations: Record<string, DossierCitation> }) {
  return (
    <li className="py-2 text-sm">
      {item.label ? <span className="mr-1 text-xs font-medium text-ink-muted">{item.label}:</span> : null}
      {item.href && !item.href.startsWith("http") ? <WorkingContextLink prefetch={false} href={item.href} className="text-ink hover:underline">{item.text}</WorkingContextLink> : <span className="text-ink">{item.text}</span>}
      {item.date ? <span className="ml-1 text-xs text-ink-muted">({item.date})</span> : null}{" "}
      <Citations refs={item.refs} citations={citations} />
    </li>
  );
}

const KIND_LABEL: Record<DossierCitation["kind"], string> = {
  profile: "profile",
  knowledge: "knowledge",
  signal: "signal",
  event: "event",
  insight: "insight",
  evidence: "evidence",
  source: "source",
  candidate: "discovered source",
};

/** Every citation resolves to a stored record; evidence links open the immutable evidence. */
function Citations({ refs, citations }: { refs: string[]; citations: Record<string, DossierCitation> }) {
  const evidence = new Map<string, DossierCitation>();
  const records: DossierCitation[] = [];
  for (const key of refs) {
    const citation = citations[key];
    if (!citation) continue;
    if (citation.kind === "evidence") evidence.set(citation.id, citation);
    else {
      records.push(citation);
      for (const ref of citation.evidence) {
        const linked = citations[`evidence:${ref.evidenceId}`];
        if (linked) evidence.set(linked.id, linked);
      }
    }
  }
  if (!records.length && !evidence.size) return null;
  return (
    <span className="text-xs text-ink-muted">
      [{records.map((record) => <span key={record.key} title={record.label}>{KIND_LABEL[record.kind]}</span>).reduce<ReactNode[]>((all, node, index) => index ? [...all, " · ", node] : [node], [])}
      {records.length && evidence.size ? " · " : ""}
      {[...evidence.values()].slice(0, 4).map((citation, index) => (
        <span key={citation.key}>
          {index ? ", " : ""}
          {citation.href ? <WorkingContextLink prefetch={false} href={citation.href} title={citation.label} className="text-brand-ink hover:underline">evidence {citation.id.slice(0, 8)}</WorkingContextLink> : `evidence ${citation.id.slice(0, 8)}`}
        </span>
      ))}
      {evidence.size > 4 ? ` +${evidence.size - 4}` : ""}]
    </span>
  );
}
