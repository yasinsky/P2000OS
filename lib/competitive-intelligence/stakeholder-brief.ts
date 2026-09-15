import type { CiBrief } from "./types";

const NOT_READY_TITLE_SUFFIX = " — not ready";

export function isBriefNotReady(brief: Pick<CiBrief, "title">) {
  return brief.title.endsWith(NOT_READY_TITLE_SUFFIX);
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
