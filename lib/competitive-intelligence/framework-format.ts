/** Framework vocabulary and the pasteable output. Client-safe: no server imports. */

export const FRAMEWORK_TEMPLATES = ["swot", "quadrant"] as const;
export type FrameworkTemplate = (typeof FRAMEWORK_TEMPLATES)[number];
export const MAX_FRAMEWORK_COMPANIES = 6;
export const SWOT_QUADRANTS = [["strengths", "Strengths"], ["weaknesses", "Weaknesses"], ["opportunities", "Opportunities"], ["threats", "Threats"]] as const;
export type SwotKey = (typeof SWOT_QUADRANTS)[number][0];

export interface FrameworkLine {
  text: string;
  citations: string[];
  unreviewed: boolean;
}

export interface FrameworkPlacement extends FrameworkLine {
  companyId: string;
  companyName: string;
  x: number;
  y: number;
}

export type FrameworkResult = {
  status: "completed" | "unresolved";
  template: FrameworkTemplate;
  title: string;
  message: string | null;
  swot: Record<SwotKey, FrameworkLine[]> | null;
  placements: FrameworkPlacement[];
  axes: { x: string; y: string } | null;
  gaps: string[];
  sources: Record<string, { label: string; href: string | null }>;
};

function lineMarkdown(line: FrameworkLine) {
  return `- ${line.text}${line.unreviewed ? " (AI, unreviewed)" : ""}`;
}

/** The pasteable version: the unreviewed label and the gaps must travel with the text. */
export function frameworkMarkdown(result: FrameworkResult) {
  const lines = [`# ${result.title}`, ""];
  if (result.swot) {
    for (const [key, label] of SWOT_QUADRANTS) lines.push(`## ${label}`, "", ...(result.swot[key].length ? result.swot[key].map(lineMarkdown) : ["- Not known from the filed material."]), "");
  }
  if (result.axes && result.placements.length) {
    lines.push(`Axes: ${result.axes.x} (x), ${result.axes.y} (y). Positions are comparative judgments, not measurements.`, "");
    for (const placement of result.placements) lines.push(`- ${placement.companyName} (${placement.x}, ${placement.y}): ${placement.text}${placement.unreviewed ? " (AI, unreviewed)" : ""}`);
    lines.push("");
  }
  if (result.gaps.length) lines.push("## Gaps", "", ...result.gaps.map((gap) => `- ${gap}`), "");
  return `${lines.join("\n").trim()}\n`;
}
