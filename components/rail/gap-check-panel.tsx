"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CompanyGap, GapCheck, GapKind } from "../../lib/competitive-intelligence/gap-check";
import { EvidenceGapSearch } from "./evidence-gap-search";
import { Button, Card, Pill } from "./primitives";

const KIND_LABELS: Record<GapKind, string> = { source_class: "Source", content_type: "Topic", period: "Period" };

export function GapCheckPanel({ check }: { check: GapCheck }) {
  const router = useRouter();
  const [research, setResearch] = useState<CompanyGap | null>(null);
  if (!check.ownName) return <Card><p className="text-sm text-ink-muted">Mark your own company in Dataset, Companies to compare against it.</p></Card>;
  if (!check.companies.length) return <Card><p className="text-sm text-ink-muted">Add a competitor to compare against {check.ownName}.</p></Card>;
  return (
    <>
      <p className="text-sm text-ink-muted">What you hold on {check.ownName} from the last 18 months that you don&apos;t hold on each competitor. Opening this costs nothing; only an approved search does.</p>
      {research ? <EvidenceGapSearch
        key={research.key}
        companies={[{ id: research.companyId, name: research.companyName }]}
        initialQuestion={research.question}
        onCaptured={() => router.refresh()}
        onClose={() => setResearch(null)}
      /> : null}
      {check.companies.map((company) => (
        <Card key={company.companyId} title={`${company.companyName} · ${company.gaps.length} gap${company.gaps.length === 1 ? "" : "s"}`}>
          {company.gaps.length ? <ul className="divide-y divide-line">{company.gaps.map((gap) => (
            <li key={gap.key} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink"><Pill>{KIND_LABELS[gap.kind]}</Pill>{gap.label}</p>
                <p className="mt-1 text-sm text-ink-muted">{gap.detail}</p>
                <p className="mt-1 text-sm text-ink">{gap.question}</p>
              </div>
              {gap.researchable
                ? <Button variant="outlined" onClick={() => setResearch(gap)}>Research</Button>
                : <span className="text-xs text-ink-muted">In Questions for you</span>}
            </li>
          ))}</ul> : <p className="text-sm text-ink-muted">No gaps against {check.ownName}.</p>}
        </Card>
      ))}
    </>
  );
}
