import { WorkingContextLink as Link } from "./working-context-link";
import type { ReactNode } from "react";
import { formatCiDate } from "../competitive-intelligence-ui";
import { REGISTER_STATE_LABELS, registerNeedsAttention, type SourceRegisterRow } from "../../lib/competitive-intelligence/source-register";
import { GradeBadge, GradeKey } from "./grade-badge";
import { ExpandableRow } from "./expandable-row";
import { Pill, type PillTone } from "./primitives";
import { SourceRegisterEditor } from "./source-register-editor";
import { SourceCandidateActions } from "./source-candidate-actions";

const stateTone: Record<SourceRegisterRow["monitoringState"], PillTone> = {
  monitor: "success",
  collect_once: "info",
  ignore: "neutral",
  needs_manual_access: "warning",
  blocked: "danger",
};

/**
 * The source register (company dossier PRD): one table for Dataset → Sources, the
 * company Sources tab and dossier section 7. Configured sources can be edited inline
 * unless their company is archived; discovered URLs require an explicit decision.
 */
export function SourceRegisterTable({ rows, ...props }: Parameters<typeof RegisterTable>[0]) {
  const thirdParty = rows.filter((row) => row.ownership === "third_party");
  return (
    <>
      <GradeKey />
      <RegisterTable rows={rows.filter((row) => row.ownership !== "third_party")} {...props} />
      {thirdParty.length ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-ink-muted">Third-party pages · {thirdParty.length} · not on the organisation&apos;s own domain, so they may be about someone else with the same name</summary>
          <div className="mt-2"><RegisterTable rows={thirdParty} {...props} /></div>
        </details>
      ) : null}
    </>
  );
}

function RegisterTable({ rows, showCompany = false, editable = true, empty, action, changes }: {
  rows: SourceRegisterRow[];
  /** Per source id: which pages appeared or disappeared since the previous capture. */
  changes?: ReadonlyMap<string, string>;
  showCompany?: boolean;
  editable?: boolean;
  empty?: string;
  /** Optional per-row action (server-rendered), e.g. Capture now. */
  action?: (row: SourceRegisterRow) => ReactNode;
}) {
  if (!rows.length) {
    return <p className="py-6 text-center text-sm text-ink-muted">{empty ?? "No sources configured or discovered yet. Run the initial scan or add a source."}</p>;
  }
  const columns = action ? 8 : 7;
  return (
    // A bounded height lets the header row stay in view while a long register scrolls inside it.
    <div className="max-h-[70vh] w-0 min-w-full overflow-auto">
      <table className="w-full min-w-[52rem] text-left text-sm">
        <thead className="text-xs text-ink-muted">
          <tr className="border-b border-line [&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:bg-surface">
            <th scope="col" className="py-2 pr-3 font-medium">Source</th>
            <th scope="col" className="py-2 pr-3 font-medium">Grade</th>
            <th scope="col" className="py-2 pr-3 font-medium">Monitoring</th>
            <th scope="col" className="py-2 pr-3 font-medium">Last check</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Evidence</th>
            <th scope="col" className="py-2 pr-3 font-medium">Note</th>
            {action ? <th scope="col" className="py-2 font-medium"><span className="sr-only">Actions</span></th> : null}
            <th scope="col" className="py-2 font-medium"><span className="sr-only">Details</span></th>
          </tr>
        </thead>
        {(["source", "candidate"] as const).map((kind) => <tbody key={kind} className="divide-y divide-line">
          <tr><th colSpan={columns} className="bg-subtle py-2 text-left text-xs font-medium">{kind === "source" ? "Configured sources" : "Discovered candidates · not configured"} · {rows.filter((row) => row.kind === kind).length}</th></tr>
          {rows.filter((row) => row.kind === kind).map((row) => (
            <ExpandableRow
              key={`${row.kind}:${row.id}`}
              colSpan={columns}
              label={row.label}
              defaultOpen={row.monitoringState === "blocked" && row.kind === "source" && Boolean(row.note) && /^Identity mismatch/i.test(row.note ?? "")}
              cells={<>
                <td className="max-w-72 py-3 pr-3">
                  <p className="truncate font-medium text-ink">{row.label}</p>
                  {showCompany && row.companyName ? (
                    <Link prefetch={false} href={`/competitive-intelligence/companies/${row.companyId}?tab=sources`} className="text-xs text-brand-ink hover:underline">{row.companyName}</Link>
                  ) : null}
                  <a href={row.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-ink-muted hover:underline">{row.url}</a>
                  <span className="text-xs text-ink-muted">{row.sourceClass.replaceAll("_", " ")}{row.kind === "candidate" ? " · discovered by a scan, not monitored" : ""}</span>
                </td>
                <td className="py-3 pr-3"><GradeBadge code={row.grade.code} explanation={row.gradeExplanation} origin={row.grade.origin} /></td>
                <td className="py-3 pr-3">
                  <Pill tone={stateTone[row.monitoringState]}>{REGISTER_STATE_LABELS[row.monitoringState]}</Pill>
                </td>
                <td className="py-3 pr-3 text-xs text-ink-muted">
                  {row.lastSuccessAt ? <>Succeeded {formatCiDate(row.lastSuccessAt)}</> : row.lastCheckedAt ? <>Checked {formatCiDate(row.lastCheckedAt)}</> : "Not checked"}
                  {row.latestStatus && !["captured", "unchanged", "not_checked"].includes(row.latestStatus) ? <><br />{row.latestStatus.replaceAll("_", " ")}</> : null}
                  {changes?.get(row.id) ? <p className="mt-1 text-ink">{changes.get(row.id)}</p> : null}
                </td>
                <td className="py-3 pr-3 text-right tabular-nums text-ink">{row.evidenceCount}</td>
                <td className="max-w-56 py-3 pr-3 text-xs text-ink-muted">
                  <p className="line-clamp-2">{row.note ?? (registerNeedsAttention(row) ? "Needs attention: see details." : "—")}</p>
                </td>
                {action ? <td className="py-3 text-right">{action(row)}</td> : null}
              </>}
              detail={<div className="grid gap-2 text-xs text-ink-muted">
                {row.monitoringState === "monitor" && row.kind === "source" ? <p>Enabled for on-demand capture. Regulator background schedules are managed in Dataset → Regulators.</p> : null}
                {row.accessMode === "adapter_required" ? <p>Needs an adapter.</p> : null}
                {row.companyStatus === "archived" ? <p>Archived · suspended.</p> : null}
                {row.note ? <p className="whitespace-pre-line text-ink">{row.note}</p> : registerNeedsAttention(row) ? (
                  <p>
                    Needs attention: this site blocks automated access or needs a login. Connect a page-fetching service so it can be read,{" "}
                    <Link prefetch={false} href="/settings?tab=keys" className="text-brand-ink underline">Connect Firecrawl or Browserless →</Link>
                    {" "}or add the page yourself with Dataset → Files, or note how to reach it below.
                  </p>
                ) : null}
                {editable && row.kind === "source" && row.companyStatus === "active" ? (
                  <SourceRegisterEditor
                    sourceId={row.id}
                    defaultCode={`${row.grade.defaultGrade.reliability}${row.grade.defaultGrade.claimType}`}
                    override={row.grade.origin === "override" ? row.grade.code : null}
                    monitoringState={row.monitoringState}
                    cadenceHours={row.cadenceHours}
                    note={row.note}
                  />
                ) : null}
                {editable && row.kind === "candidate" && row.companyStatus === "active" ? <SourceCandidateActions id={row.id} companyId={row.companyId} collectable={row.accessMode === "collectable"} ignored={row.monitoringState === "ignore"} /> : null}
              </div>}
            />
          ))}
        </tbody>)}
      </table>
    </div>
  );
}
