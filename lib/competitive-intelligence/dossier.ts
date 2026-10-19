import type { Matrix, TimelineItem } from "../context-view";
import { groupTimelineByMonth, monthLabel } from "../context-view";
import type { CiInsight } from "./types";

// The market dossier export is a deterministic Markdown file of what PMM OS already
// holds for a scope. No AI call, no new claims: every line comes from stored
// insights, evidence, briefs or the latest stored company dossier versions.

export const DOSSIER_SECTIONS = [
  ["insights", "Insights"],
  ["actions", "Recommended actions"],
  ["matrix", "Theme matrix"],
  ["timeline", "Timeline"],
  ["briefs", "Briefs"],
  ["company_dossiers", "Company dossiers"],
] as const;
export type DossierSection = (typeof DOSSIER_SECTIONS)[number][0];

export function parseDossierSections(value: string | null | undefined): DossierSection[] {
  const requested = new Set((value ?? "").split(",").map((item) => item.trim()));
  const sections = DOSSIER_SECTIONS.map(([id]) => id).filter((id) => requested.has(id));
  return sections.length ? sections : DOSSIER_SECTIONS.map(([id]) => id);
}

export type DossierData = {
  generatedAt: string;
  scopeLabel: string;
  sections: DossierSection[];
  insights: CiInsight[];
  matrix: Matrix;
  timeline: TimelineItem[];
  briefs: { companyName: string; title: string; version: number; generatedAt: string }[];
  /** Latest active company dossier per company in scope, as stored (never recomposed here). */
  companyDossiers?: { companyName: string; version: number; composedAt: string; markdown: string }[];
};

/** Nests a stored company dossier under the export's "Company dossiers" heading: its headings move down two levels. */
export function nestDossierMarkdown(markdown: string) {
  return markdown.split("\n").map((line) => (/^#{1,4} /.test(line) ? `##${line}` : line)).join("\n").trim();
}

const escapeCell = (value: string) => value.replaceAll("|", "\\|").replaceAll("\n", " ");

export function buildDossierMarkdown(data: DossierData): string {
  const has = (section: DossierSection) => data.sections.includes(section);
  const lines: string[] = [
    "# Market dossier",
    "",
    `Generated ${data.generatedAt.slice(0, 10)} · Scope: ${data.scopeLabel}`,
    "",
    "_Built only from stored evidence, insights and briefs. Each insight keeps its evidence references._",
  ];

  if (has("insights")) {
    lines.push("", "## Insights", "");
    if (!data.insights.length) lines.push("No active insights in this scope.");
    for (const insight of data.insights) {
      lines.push(`### ${insight.title}`, "", `${insight.companyName} · score ${insight.finalScore}/100 · confidence ${insight.confidence}/100`, "", insight.summary);
      if (insight.implications.length) lines.push("", "**Why it matters**", ...insight.implications.map((item) => `- ${item}`));
      if (insight.evidence.length) {
        lines.push("", "**Evidence**", ...insight.evidence.map((item) => `- ${item.title}${item.originalUrl ? ` (${item.originalUrl})` : ""}`));
      }
      lines.push("");
    }
  }

  if (has("actions")) {
    lines.push("", "## Recommended actions", "");
    const actions = data.insights.flatMap((insight) => insight.recommendedActions.map((action) => ({ action, insight })));
    if (!actions.length) lines.push("No recommended actions in this scope.");
    for (const { action, insight } of actions) lines.push(`- ${action} — ${insight.companyName}: ${insight.title}`);
  }

  if (has("matrix")) {
    lines.push("", "## Theme matrix", "", "Evidence items per theme and company.", "");
    if (!data.matrix.rows.length) lines.push("No categorised evidence in this scope.");
    else {
      lines.push(`| Theme | ${data.matrix.columns.map((column) => escapeCell(column.isSelf ? `${column.name} (Self)` : column.name)).join(" | ")} |`);
      lines.push(`| --- | ${data.matrix.columns.map(() => "---:").join(" | ")} |`);
      for (const row of data.matrix.rows) lines.push(`| ${escapeCell(row.label)} | ${row.cells.join(" | ")} |`);
    }
  }

  if (has("timeline")) {
    lines.push("", "## Timeline", "");
    if (!data.timeline.length) lines.push("No evidence in this scope.");
    for (const group of groupTimelineByMonth(data.timeline)) {
      lines.push(`### ${monthLabel(group.month)}`, "");
      for (const item of group.items) lines.push(`- ${item.date.slice(0, 10)} · ${item.companyName} · ${item.title}`);
      lines.push("");
    }
  }

  if (has("briefs")) {
    lines.push("", "## Briefs", "");
    if (!data.briefs.length) lines.push("No ready briefs in this scope.");
    for (const brief of data.briefs) lines.push(`- ${brief.companyName}: ${brief.title} (v${brief.version}, ${brief.generatedAt.slice(0, 10)})`);
  }

  if (has("company_dossiers")) {
    lines.push("", "## Company dossiers", "");
    const dossiers = data.companyDossiers ?? [];
    if (!dossiers.length) lines.push("No company dossiers composed for this scope.");
    for (const dossier of dossiers) lines.push(nestDossierMarkdown(dossier.markdown), "");
  }

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
