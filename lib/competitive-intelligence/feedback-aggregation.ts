import type { CiFeedbackRecord } from "./feedback";
import { CI_STAGE_PRIOR_RULES, buyingStageLabel } from "./stage-prior";

/**
 * Feedback aggregation (framework "Data problems" 4, plan 5.D). Rolls ci_feedback decisions
 * up by source class, host, claim type, stage, provider and model, keeps the policy versions
 * each pattern was observed under, and proposes policy changes as a Markdown list.
 *
 * Pure and read-only. A proposal is text: applying one is a code change with a new policy
 * version (a rule edit in stage-prior.ts, a grade default in grades.ts, a ranking policy
 * bump, a router preference). Nothing here writes to any table or setting.
 */

export const CI_FEEDBACK_REPORT_VERSION = "1.0.0";

export const CI_AGGREGATION_THRESHOLDS = {
  /** A pattern needs at least this many decisions before it can produce a proposal. */
  minDecisions: 5,
  /** Share of negative decisions (reject, correct against the rule, override) that triggers a proposal. */
  minNegativeShare: 0.6,
  /** Stage-rule proposals need this many corrections touching the rule. */
  minRuleCorrections: 3,
} as const;

export const CI_AGGREGATION_DIMENSIONS = ["sourceClass", "host", "claimType", "stage", "provider", "model"] as const;
export type CiAggregationDimension = (typeof CI_AGGREGATION_DIMENSIONS)[number];

export const CI_DIMENSION_LABELS: Record<CiAggregationDimension, string> = {
  sourceClass: "Source class",
  host: "Host",
  claimType: "Claim type",
  stage: "Buying stage",
  provider: "Provider",
  model: "Model",
};

export interface PatternRollup {
  key: string;
  total: number;
  accept: number;
  edit: number;
  reject: number;
  correct: number;
  gradeOverride: number;
  ignore: number;
  /** reject + correct + grade_override + ignore over total */
  negativeShare: number;
  /** Policy versions the decisions were recorded under, by policy name. */
  policyVersions: Record<string, string[]>;
}

export interface PolicyProposal {
  id: string;
  kind: "stage_prior_rule" | "signal_confidence" | "provider_model" | "grade_default" | "ignore_pattern";
  /** The rule, table or policy the change would touch. */
  target: string;
  title: string;
  rationale: string;
  evidence: { matching: number; total: number; samples: string[] };
  /** What a maintainer would change; always a versioned code change, never automatic. */
  proposedChange: string;
}

export interface FeedbackReport {
  version: string;
  generatedAt: string;
  totalDecisions: number;
  firstDecisionAt: string | null;
  lastDecisionAt: string | null;
  byDecision: Record<string, number>;
  policyVersions: Record<string, string[]>;
  dimensions: Record<CiAggregationDimension, PatternRollup[]>;
  proposals: PolicyProposal[];
  /** Always false: the report proposes, it never applies. */
  appliedAnything: false;
}

function patternValue(record: CiFeedbackRecord, dimension: CiAggregationDimension): string | null {
  const pattern = record.pattern as Record<string, unknown>;
  const raw = dimension === "provider" ? pattern.providerId : dimension === "model" ? pattern.modelId : pattern[dimension];
  if (raw === undefined || raw === null || raw === "") return null;
  return String(raw);
}

function addVersions(target: Record<string, Set<string>>, versions: Record<string, string> | undefined) {
  for (const [name, version] of Object.entries(versions ?? {})) {
    if (typeof version !== "string" || !version) continue;
    (target[name] ??= new Set()).add(version);
  }
}

function sortedVersions(source: Record<string, Set<string>>) {
  return Object.fromEntries(Object.entries(source).sort(([a], [b]) => a.localeCompare(b)).map(([name, set]) => [name, [...set].sort()]));
}

function rollup(records: CiFeedbackRecord[], dimension: CiAggregationDimension): PatternRollup[] {
  const groups = new Map<string, { counts: PatternRollup; versions: Record<string, Set<string>> }>();
  for (const record of records) {
    const key = patternValue(record, dimension);
    if (!key) continue;
    const group = groups.get(key) ?? {
      counts: { key, total: 0, accept: 0, edit: 0, reject: 0, correct: 0, gradeOverride: 0, ignore: 0, negativeShare: 0, policyVersions: {} },
      versions: {},
    };
    group.counts.total += 1;
    if (record.decision === "accept") group.counts.accept += 1;
    else if (record.decision === "edit") group.counts.edit += 1;
    else if (record.decision === "reject") group.counts.reject += 1;
    else if (record.decision === "correct") group.counts.correct += 1;
    else if (record.decision === "grade_override") group.counts.gradeOverride += 1;
    else if (record.decision === "ignore") group.counts.ignore += 1;
    addVersions(group.versions, record.policyVersions);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ counts, versions }) => ({
    ...counts,
    negativeShare: counts.total ? (counts.reject + counts.correct + counts.gradeOverride + counts.ignore) / counts.total : 0,
    policyVersions: sortedVersions(versions),
  })).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function stageRuleProposals(records: CiFeedbackRecord[]): PolicyProposal[] {
  const corrections = records.filter((record) => record.entityType === "evidence_stage" && record.decision === "correct");
  const byRule = new Map<string, CiFeedbackRecord[]>();
  for (const record of corrections) {
    const rule = (record.pattern as Record<string, unknown>).priorRule;
    if (typeof rule !== "string" || !rule) continue;
    byRule.set(rule, [...(byRule.get(rule) ?? []), record]);
  }
  const proposals: PolicyProposal[] = [];
  for (const [ruleId, items] of byRule) {
    // The prior was wrong when the person ended up on a different stage than the rule's.
    const wrong = items.filter((record) => {
      const pattern = record.pattern as Record<string, unknown>;
      return pattern.priorSlug && pattern.stage !== pattern.priorSlug;
    });
    if (items.length < CI_AGGREGATION_THRESHOLDS.minRuleCorrections || wrong.length / items.length < CI_AGGREGATION_THRESHOLDS.minNegativeShare) continue;
    const rule = CI_STAGE_PRIOR_RULES.find((candidate) => candidate.id === ruleId);
    const chosen = new Map<string, number>();
    for (const record of wrong) {
      const stage = String((record.pattern as Record<string, unknown>).stage ?? "none");
      chosen.set(stage, (chosen.get(stage) ?? 0) + 1);
    }
    const [topStage, topCount] = [...chosen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? ["none", 0];
    const hosts = [...new Set(wrong.map((record) => String((record.pattern as Record<string, unknown>).host ?? "")).filter(Boolean))].slice(0, 3);
    proposals.push({
      id: `stage-rule-${ruleId}`,
      kind: "stage_prior_rule",
      target: `stage-prior.ts rule ${ruleId}${rule ? ` (${rule.description})` : ""}`,
      title: `Stage prior ${ruleId} was wrong in ${wrong.length} of ${items.length} corrections`,
      rationale: `People moved evidence away from the stage this rule assigns${rule ? ` (${buyingStageLabel(rule.stage)})` : ""}. The most common correction was ${topStage === "none" ? "no single stage" : buyingStageLabel(topStage) ?? topStage} (${topCount}).`,
      evidence: { matching: wrong.length, total: items.length, samples: hosts },
      proposedChange: `Review rule ${ruleId}: narrow its pattern, lower its confidence, or point it at ${topStage === "none" ? "no stage" : buyingStageLabel(topStage) ?? topStage}. Ship it as a new CI_STAGE_POLICY_VERSION.`,
    });
  }
  return proposals;
}

function signalProposals(records: CiFeedbackRecord[]): PolicyProposal[] {
  const signals = records.filter((record) => record.entityType === "signal");
  const proposals: PolicyProposal[] = [];
  for (const dimension of ["sourceClass", "host", "claimType", "stage"] as const) {
    for (const row of rollup(signals, dimension)) {
      const negative = row.reject;
      if (row.total < CI_AGGREGATION_THRESHOLDS.minDecisions || negative / row.total < CI_AGGREGATION_THRESHOLDS.minNegativeShare) continue;
      proposals.push({
        id: `signal-${dimension}-${row.key}`,
        kind: "signal_confidence",
        target: `ranking policy ${(row.policyVersions.ranking ?? []).join(", ") || "current"} (${CI_DIMENSION_LABELS[dimension].toLowerCase()} ${row.key})`,
        title: `Signals with ${CI_DIMENSION_LABELS[dimension].toLowerCase()} ${row.key} were rejected in ${negative} of ${row.total} reviews`,
        rationale: `Reviewers rejected ${percent(negative / row.total)} of the signals in this pattern, so extracted confidence there overstates how useful they are.`,
        evidence: { matching: negative, total: row.total, samples: [] },
        proposedChange: `Consider a bounded confidence reduction or a higher acceptance threshold for this pattern, shipped as a new CI_RANKING_POLICY_VERSION.`,
      });
    }
  }
  return proposals;
}

function modelProposals(records: CiFeedbackRecord[]): PolicyProposal[] {
  const proposals: PolicyProposal[] = [];
  for (const dimension of ["provider", "model"] as const) {
    for (const row of rollup(records.filter((record) => record.entityType === "signal"), dimension)) {
      if (row.total < CI_AGGREGATION_THRESHOLDS.minDecisions || row.reject / row.total < CI_AGGREGATION_THRESHOLDS.minNegativeShare) continue;
      proposals.push({
        id: `model-${dimension}-${row.key}`,
        kind: "provider_model",
        target: `router task preference (${dimension} ${row.key})`,
        title: `${CI_DIMENSION_LABELS[dimension]} ${row.key}: ${row.reject} of ${row.total} signals rejected`,
        rationale: `Signals produced by this ${dimension} are rejected ${percent(row.reject / row.total)} of the time.`,
        evidence: { matching: row.reject, total: row.total, samples: [] },
        proposedChange: `Review the extraction task's ${dimension} preference in the AI routing policy, or send this as router feedback. No preference changes automatically.`,
      });
    }
  }
  return proposals;
}

function gradeProposals(records: CiFeedbackRecord[]): PolicyProposal[] {
  const overrides = records.filter((record) => record.decision === "grade_override");
  const bySourceClass = new Map<string, CiFeedbackRecord[]>();
  for (const record of overrides) {
    const sourceClass = (record.pattern as Record<string, unknown>).sourceClass;
    if (typeof sourceClass !== "string" || !sourceClass) continue;
    bySourceClass.set(sourceClass, [...(bySourceClass.get(sourceClass) ?? []), record]);
  }
  const proposals: PolicyProposal[] = [];
  for (const [sourceClass, items] of bySourceClass) {
    const targets = new Map<string, number>();
    for (const record of items) {
      const to = String((record.pattern as Record<string, unknown>).toGrade ?? "");
      if (to) targets.set(to, (targets.get(to) ?? 0) + 1);
    }
    const [grade, count] = [...targets.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? ["", 0];
    if (!grade || count < CI_AGGREGATION_THRESHOLDS.minRuleCorrections || count / items.length < CI_AGGREGATION_THRESHOLDS.minNegativeShare) continue;
    proposals.push({
      id: `grade-${sourceClass}`,
      kind: "grade_default",
      target: `grades.ts default for ${sourceClass.replaceAll("_", " ")}`,
      title: `Default grade for ${sourceClass.replaceAll("_", " ")} overridden to ${grade} in ${count} of ${items.length} overrides`,
      rationale: "Several sources of this class were manually re-graded the same way, which suggests the default grade is off.",
      evidence: { matching: count, total: items.length, samples: [] },
      proposedChange: `Consider making ${grade} the default grade for this source class in grades.ts.`,
    });
  }
  return proposals;
}

function ignoreProposals(records: CiFeedbackRecord[]): PolicyProposal[] {
  const ignored = records.filter((record) => record.decision === "ignore");
  return rollup(ignored, "host")
    .filter((row) => row.total >= CI_AGGREGATION_THRESHOLDS.minDecisions)
    .map((row) => ({
      id: `ignore-host-${row.key}`,
      kind: "ignore_pattern" as const,
      target: `discovery suggestions for host ${row.key}`,
      title: `${row.total} suggestions from ${row.key} were ignored`,
      rationale: "Repeatedly ignored suggestions from one host add review noise.",
      evidence: { matching: row.total, total: row.total, samples: [] },
      proposedChange: "Consider excluding this host from competitor discovery or lowering its corroboration weight, as a versioned discovery rule.",
    }));
}

/** Rolls feedback up and proposes policy changes. Pure: same records and clock, same report. */
export function aggregateFeedback(records: CiFeedbackRecord[], options: { now?: Date } = {}): FeedbackReport {
  const byDecision: Record<string, number> = {};
  const versions: Record<string, Set<string>> = {};
  let first: string | null = null;
  let last: string | null = null;
  for (const record of records) {
    byDecision[record.decision] = (byDecision[record.decision] ?? 0) + 1;
    addVersions(versions, record.policyVersions);
    if (!first || record.createdAt < first) first = record.createdAt;
    if (!last || record.createdAt > last) last = record.createdAt;
  }
  const dimensions = Object.fromEntries(
    CI_AGGREGATION_DIMENSIONS.map((dimension) => [dimension, rollup(records, dimension)]),
  ) as Record<CiAggregationDimension, PatternRollup[]>;
  const proposals = [
    ...stageRuleProposals(records),
    ...signalProposals(records),
    ...modelProposals(records),
    ...gradeProposals(records),
    ...ignoreProposals(records),
  ].sort((a, b) => b.evidence.matching - a.evidence.matching || a.id.localeCompare(b.id));
  return {
    version: CI_FEEDBACK_REPORT_VERSION,
    generatedAt: (options.now ?? new Date()).toISOString(),
    totalDecisions: records.length,
    firstDecisionAt: first,
    lastDecisionAt: last,
    byDecision,
    policyVersions: sortedVersions(versions),
    dimensions,
    proposals,
    appliedAnything: false,
  };
}

function versionText(versions: Record<string, string[]>) {
  const entries = Object.entries(versions).filter(([name]) => ["ranking", "pipeline", "stagePolicy", "signalExtraction"].includes(name));
  return entries.length ? entries.map(([name, list]) => `${name} ${list.join("/")}`).join("; ") : "none recorded";
}

/** Markdown policy-change proposal list. Reading it changes nothing. */
export function renderFeedbackReportMarkdown(report: FeedbackReport): string {
  const lines: string[] = [
    "# Policy review: proposed changes from reviewer feedback",
    "",
    `Generated ${report.generatedAt} from ${report.totalDecisions} recorded decision${report.totalDecisions === 1 ? "" : "s"}` +
      (report.firstDecisionAt ? ` (${report.firstDecisionAt.slice(0, 10)} to ${report.lastDecisionAt?.slice(0, 10)}).` : "."),
    "",
    "This report proposes; it changes nothing. Applying a proposal is a code change shipped with a new policy version.",
    `Policy versions seen: ${versionText(report.policyVersions)}.`,
    "",
    "## Proposals",
    "",
  ];
  if (!report.proposals.length) {
    lines.push(report.totalDecisions
      ? `No pattern crosses the proposal thresholds yet (at least ${CI_AGGREGATION_THRESHOLDS.minDecisions} decisions and ${percent(CI_AGGREGATION_THRESHOLDS.minNegativeShare)} negative).`
      : "No feedback decisions have been recorded yet. Accept, reject, correct or override something and run this again.");
  }
  for (const [index, proposal] of report.proposals.entries()) {
    lines.push(
      `${index + 1}. **${proposal.title}** → ${proposal.target}`,
      `   - Why: ${proposal.rationale}`,
      `   - Evidence: ${proposal.evidence.matching} of ${proposal.evidence.total}${proposal.evidence.samples.length ? ` (for example ${proposal.evidence.samples.join(", ")})` : ""}`,
      `   - Proposed change: ${proposal.proposedChange}`,
    );
  }
  lines.push("", "## Rollups", "");
  for (const dimension of CI_AGGREGATION_DIMENSIONS) {
    const rows = report.dimensions[dimension];
    lines.push(`### ${CI_DIMENSION_LABELS[dimension]}`, "");
    if (!rows.length) {
      lines.push("No decisions carry this dimension yet.", "");
      continue;
    }
    lines.push("| Pattern | Decisions | Accepted | Edited | Rejected | Corrected | Overridden | Ignored | Negative | Policy versions |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    for (const row of rows.slice(0, 15)) {
      lines.push(`| ${row.key.replaceAll("|", "\\|")} | ${row.total} | ${row.accept} | ${row.edit} | ${row.reject} | ${row.correct} | ${row.gradeOverride} | ${row.ignore} | ${percent(row.negativeShare)} | ${versionText(row.policyVersions)} |`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
