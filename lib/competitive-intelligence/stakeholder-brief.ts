import type { CiBrief } from "./types";

export function briefReadiness(brief: Pick<CiBrief, "readiness" | "evidenceCount">) {
  const gate = brief.readiness;
  if (!gate) return { status: "unverified" as const, missing: ["This legacy output has no saved readiness check. Inspect its sources and recompose to verify it."] };
  if (!Array.isArray(gate.missing) || gate.missing.some((item) => typeof item !== "string") ||
    [gate.distinctEvidenceCount, gate.recentEvidenceCount, gate.officialEvidenceCount, gate.insightCount].some((count) => !Number.isFinite(count) || count < 0)) {
    return { status: "unverified" as const, missing: ["The saved readiness check is invalid. Inspect sources and recompose this output."] };
  }
  if (gate.status !== "ready" || gate.distinctEvidenceCount < 2 || gate.recentEvidenceCount < 1 || gate.insightCount < 1 || brief.evidenceCount < 2 || gate.missing.length) {
    return { status: "insufficient" as const, missing: gate.missing.length ? gate.missing : ["This output lacks enough distinct evidence or completed insights. Capture and analyze current evidence, then recompose."] };
  }
  return { status: "ready" as const, missing: [] };
}

export function isBriefNotReady(brief: Pick<CiBrief, "readiness" | "evidenceCount">) {
  return briefReadiness(brief).status !== "ready";
}

// Removes named "## Heading" sections (heading plus body) from brief markdown.
export function stripBriefSections(markdown: string, headingsToRemove: readonly string[]) {
  const headingSet = new Set(headingsToRemove);
  const lines = markdown.split("\n");
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const heading = line.match(/^##\s+(.*)$/);
    if (heading) {
      skipping = headingSet.has(heading[1].trim());
      if (skipping) continue;
    }
    if (!skipping) kept.push(line);
  }
  while (kept.length && kept[kept.length - 1] === "") kept.pop();
  return kept.join("\n");
}

export interface StakeholderHeadline {
  title: string;
  summary: string;
}

// Reads the frozen "## What changed" bullets so headline cards never drift from the brief text below them.
export function parseWhatChangedHeadlines(markdown: string): StakeholderHeadline[] {
  const lines = markdown.split("\n");
  const headlines: StakeholderHeadline[] = [];
  let inSection = false;
  for (const line of lines) {
    const heading = line.match(/^##\s+(.*)$/);
    if (heading) {
      inSection = heading[1].trim() === "What changed";
      continue;
    }
    if (!inSection) continue;
    const bullet = line.match(/^-\s+\*\*([^*]+)\*\*\s+—\s+(.*)$/);
    if (bullet) headlines.push({ title: bullet[1].trim(), summary: bullet[2].trim() });
  }
  return headlines;
}
