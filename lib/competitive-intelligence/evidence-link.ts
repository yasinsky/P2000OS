export type EvidenceLinkSource = { evidenceId: string; claim: string; excerpt: string };
export type EvidenceArrival = "review" | "knowledge";

/** Link to the stored evidence, carrying what the reader is checking so the page can say why they are there. */
export function evidenceHref(reference: EvidenceLinkSource, from: EvidenceArrival) {
  const params = new URLSearchParams({ from, claim: reference.claim.slice(0, 300), excerpt: reference.excerpt.slice(0, 400) });
  return `/competitive-intelligence/evidence/${reference.evidenceId}?${params}`;
}

/** Reads the arrival context from the page's search params; anything unexpected is ignored. */
export function readArrival(query: Record<string, string | string[] | undefined> | undefined): { from: EvidenceArrival; claim: string; excerpt: string } | null {
  const pick = (key: string) => { const value = query?.[key]; return (Array.isArray(value) ? value[0] : value) ?? ""; };
  const from = pick("from");
  if (from !== "review" && from !== "knowledge") return null;
  return { from, claim: pick("claim").slice(0, 300), excerpt: pick("excerpt").slice(0, 400) };
}
