"use client";

import Link from "next/link";
import type { CompanyGap, GapCheck, GapKind } from "../../lib/competitive-intelligence/gap-check";
import { GapResearchProvider, useGapResearch } from "./gap-research";
import { Button, Card, Pill } from "./primitives";

const KIND_LABELS: Record<GapKind, string> = { source_class: "Source", content_type: "Topic", period: "Period" };

function GapList({ check, shownInGrid }: { check: GapCheck; shownInGrid: number }) {
  const open = useGapResearch();
  if (!check.ownName) return <Card><p className="text-sm text-ink-muted">Mark your own company in Dataset, Companies to compare against it.</p></Card>;
  if (!check.companies.length) return <Card><p className="text-sm text-ink-muted">Add a competitor to compare against {check.ownName}.</p></Card>;
  return (
    <>
      <p className="text-sm text-ink-muted">What you hold on {check.ownName} from the last 18 months that you don&apos;t hold on each competitor. Opening this costs nothing; only an approved search does.{shownInGrid ? ` Source classes you hold and they lack are marked ▲ in the grid above (${shownInGrid}).` : ""}</p>
      {check.companies.map((company) => (
        <Card key={company.companyId} title={`${company.companyName} · ${company.gaps.length} other gap${company.gaps.length === 1 ? "" : "s"}`}>
          {company.gaps.length ? <ul className="divide-y divide-line">{company.gaps.map((gap: CompanyGap) => (
            <li key={gap.key} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink"><Pill>{KIND_LABELS[gap.kind]}</Pill>{gap.label}</p>
                <p className="mt-1 text-sm text-ink-muted">{gap.detail}</p>
                <p className="mt-1 text-sm text-ink">{gap.question}</p>
              </div>
              {gap.researchable && open
                ? <Button variant="outlined" onClick={() => open(gap)}>Research</Button>
                : <Link prefetch={false} href="/exploration?tab=statements&view=questions" className="text-xs text-brand-ink underline">In Questions for you</Link>}
            </li>
          ))}</ul> : <p className="text-sm text-ink-muted">No other gaps against {check.ownName}.</p>}
        </Card>
      ))}
    </>
  );
}

/**
 * The gap list. Inside a GapResearchProvider (the Coverage view) it shares the research drawer with the marks on the
 * grid; on its own (Exploration) it brings its own. `shownInGrid` counts source-class gaps shown on the grid instead.
 */
export function GapCheckPanel({ check, shownInGrid = 0, shared = false }: { check: GapCheck; shownInGrid?: number; shared?: boolean }) {
  const list = <GapList check={check} shownInGrid={shownInGrid} />;
  return shared ? list : <GapResearchProvider>{list}</GapResearchProvider>;
}
