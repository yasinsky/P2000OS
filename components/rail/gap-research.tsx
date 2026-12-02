"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { CompanyGap } from "../../lib/competitive-intelligence/gap-check";
import { EvidenceGapSearch } from "./evidence-gap-search";

const GapResearchContext = createContext<((gap: CompanyGap) => void) | null>(null);

/** Opens the (approval-gated) gap search for a gap from anywhere under it: the gap list and the marks on the coverage grid. */
export function GapResearchProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [research, setResearch] = useState<CompanyGap | null>(null);
  return (
    <GapResearchContext.Provider value={setResearch}>
      {research ? <EvidenceGapSearch
        key={research.key}
        companies={[{ id: research.companyId, name: research.companyName }]}
        initialQuestion={research.question}
        onCaptured={() => router.refresh()}
        onClose={() => setResearch(null)}
      /> : null}
      {children}
    </GapResearchContext.Provider>
  );
}

export function useGapResearch() {
  return useContext(GapResearchContext);
}

/** The mark on a coverage-grid cell where you hold material in that class and the company has none. */
export function GapCellMark({ gap }: { gap: CompanyGap }) {
  const open = useGapResearch();
  const title = `${gap.detail} ${gap.researchable ? "Select to research it." : "Only you can answer this; see Questions for you."}`;
  if (!open || !gap.researchable) return <span title={title} className="block text-[10px] font-medium leading-tight text-warning"><span aria-hidden="true">▲</span><span className="sr-only">Gap: {title}</span></span>;
  return (
    <button type="button" title={title} onClick={() => open(gap)} className="block w-full text-[10px] font-medium leading-tight text-warning underline decoration-dotted">
      <span aria-hidden="true">▲ Research</span><span className="sr-only">Gap: {title}</span>
    </button>
  );
}
