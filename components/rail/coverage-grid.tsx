import Link from "next/link";
import type { CiCompanyCoverage, CiCoverageCell } from "../../lib/competitive-intelligence/coverage";
import {
  CI_CHECKLIST_SOURCE_CLASSES,
  CI_COVERAGE_STATE_LABELS,
  CI_DECISION_LABELS as DECISION_LABELS,
  CI_SOURCE_CLASS_LABELS,
  type CiCoverageState,
} from "../../lib/competitive-intelligence/onboarding-vocabulary";
import { companyColor } from "../../lib/scope";
import { gapCellKey, type CompanyGap } from "../../lib/competitive-intelligence/gap-check";
import { GapCellMark } from "./gap-research";

const stateStyles: Record<CiCoverageState, string> = {
  found: "bg-success-tint text-success",
  needs_adapter: "bg-warning-tint text-warning",
  blocked: "bg-danger-tint text-danger",
  not_found: "bg-subtle text-ink-muted",
};

const stateMarks: Record<CiCoverageState, string> = {
  found: "●",
  needs_adapter: "◐",
  blocked: "✕",
  not_found: "○",
};

function cellTitle(company: CiCompanyCoverage, cell: CiCoverageCell) {
  const parts = [
    `${company.companyName} · ${CI_SOURCE_CLASS_LABELS[cell.sourceClass]}: ${CI_COVERAGE_STATE_LABELS[cell.state]}`,
    cell.decision ? `Decision: ${DECISION_LABELS[cell.decision]}${cell.decided ? "" : " (scanner default)"}` : "No decision",
    ...cell.urls.slice(0, 3),
  ];
  return parts.join("\n");
}

/**
 * Setup dashboard: companies × source classes with the manifest state of each cell
 * (found, not found, needs adapter, blocked) and the decision in force. The seed of
 * the dossier source register; read-only, decisions are made per company.
 */
export function CoverageGrid({ coverage, emptyMessage = "No companies yet. Add your company and competitors to see coverage.", gaps }: {
  coverage: CiCompanyCoverage[];
  emptyMessage?: string;
  /** Source-class gaps against your own company, by cell (`{companyId}:{sourceClass}`): marked ▲ where you hold material and they have none. */
  gaps?: ReadonlyMap<string, CompanyGap>;
}) {
  if (!coverage.length) return <p className="py-6 text-center text-sm text-ink-muted">{emptyMessage}</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-center text-xs">
          <caption className="sr-only">Source coverage per company and source class</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 bg-surface pb-2 pr-3 text-left font-medium text-ink-muted">Company</th>
              {CI_CHECKLIST_SOURCE_CLASSES.map((sourceClass) => (
                <th key={sourceClass} scope="col" className="px-1 pb-2 align-bottom font-medium text-ink-muted">
                  <span className="block max-w-[5.5rem] leading-tight">{CI_SOURCE_CLASS_LABELS[sourceClass]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coverage.map((company) => (
              <tr key={company.companyId} className="border-t border-line">
                <th scope="row" className="sticky left-0 bg-surface py-2 pr-3 text-left font-normal">
                  <Link prefetch={false} href={`/competitive-intelligence/companies/${company.companyId}`} className="inline-flex items-center gap-1.5 text-sm text-ink hover:underline">
                    <span aria-hidden="true" className="size-2 rounded-full" style={{ background: companyColor(company.companyId) }} />
                    {company.companyName}
                    {company.isSelf ? <span className="rounded bg-brand-tint px-1 text-[10px] font-medium text-brand-ink">You</span> : null}
                  </Link>
                  {!company.scanned ? <span className="block text-[11px] text-ink-muted">Not scanned yet</span> : null}
                </th>
                {company.cells.map((cell) => (
                  <td key={cell.sourceClass} className="p-0.5">
                    <div title={cellTitle(company, cell)} className={`rounded px-1 py-1.5 ${company.scanned ? stateStyles[cell.state] : "bg-subtle text-ink-muted"}`}>
                      <span aria-hidden="true">{company.scanned ? stateMarks[cell.state] : "–"}</span>
                      <span className="sr-only">{company.scanned ? CI_COVERAGE_STATE_LABELS[cell.state] : "Not scanned"}</span>
                      {cell.decision && cell.state !== "not_found" ? (
                        <span className="block truncate text-[10px] leading-tight">{DECISION_LABELS[cell.decision]}</span>
                      ) : null}
                      {gaps?.get(gapCellKey(company.companyId, cell.sourceClass)) ? <GapCellMark gap={gaps.get(gapCellKey(company.companyId, cell.sourceClass))!} /> : null}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-muted">
        {(Object.keys(stateMarks) as CiCoverageState[]).map((state) => (
          <span key={state}><span aria-hidden="true">{stateMarks[state]}</span> {CI_COVERAGE_STATE_LABELS[state]}</span>
        ))}
        {gaps?.size ? <span><span aria-hidden="true">▲</span> You hold material in this class and this company has none</span> : null}
        <span>Decisions under each mark: what you chose, or the scanner&apos;s default until you choose.</span>
        <span>LinkedIn comes from up to 8 recent search snippets, so older posts need uploading by hand.</span>
      </p>
    </div>
  );
}
