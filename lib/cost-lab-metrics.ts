import { calculateCost } from "./cost-calculation";
import { workflowActionLabel } from "./cost-lab-workflow-label";
import type { Budget, RateDefinition, UsageEvent } from "./types";

export interface SpendTotalRow {
  workflow: string;
  companyName: string | null;
  costUsd: number;
  credits: number;
}

export interface SpendTotal {
  label: string;
  costUsd: number;
  credits: number;
}

const SHARED_LABEL = "Shared · not linked to a company";

function totalsBy(rows: SpendTotalRow[], label: (row: SpendTotalRow) => string): SpendTotal[] {
  const totals = new Map<string, SpendTotal>();
  for (const row of rows) {
    const key = label(row);
    const total = totals.get(key) ?? { label: key, costUsd: 0, credits: 0 };
    total.costUsd += row.costUsd;
    total.credits += row.credits;
    totals.set(key, total);
  }
  return [...totals.values()].sort((left, right) => right.costUsd - left.costUsd || right.credits - left.credits);
}

/** Totals by company and by task. Work tied to no one company stays visible as a shared line. */
export function spendTotals(rows: SpendTotalRow[]) {
  return {
    byCompany: totalsBy(rows, (row) => row.companyName ?? SHARED_LABEL),
    byTask: totalsBy(rows, (row) => workflowActionLabel(row.workflow)),
  };
}

export function periodFor(now: Date) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return {
    start,
    end,
    days,
    elapsedDays: Math.min(now.getUTCDate(), days),
    label: new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(start),
    shortMonth: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(start),
  };
}

export function monthEvents(events: UsageEvent[], now: Date) {
  const period = periodFor(now);
  return events.filter((event) => {
    const date = new Date(event.timestamp);
    return date >= period.start && date < period.end;
  });
}

export function sumEstimated(events: UsageEvent[]) {
  return events.reduce((sum, event) => sum + (event.estimatedCostUsd ?? 0), 0);
}

export function sumConfirmed(events: UsageEvent[]) {
  return events.reduce((sum, event) => sum + (event.confirmedCostUsd ?? 0), 0);
}

export function aggregateCost(events: UsageEvent[], key: keyof Pick<UsageEvent, "providerName" | "workflow" | "model" | "projectName" | "module" | "task">, limit = 4) {
  const totals = new Map<string, number>();
  for (const event of events) {
    if (event.estimatedCostUsd == null) continue;
    const label = String(event[key]);
    totals.set(label, (totals.get(label) ?? 0) + event.estimatedCostUsd);
  }
  return [...totals].map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

export function costPerSuccessfulOperation(events: UsageEvent[], limit = 4) {
  const totals = new Map<string, { cost: number; count: number }>();
  for (const event of events) {
    if (event.status !== "success" || event.estimatedCostUsd == null) continue;
    const current = totals.get(event.workflow) ?? { cost: 0, count: 0 };
    current.cost += event.estimatedCostUsd;
    current.count += 1;
    totals.set(event.workflow, current);
  }
  return [...totals].map(([label, value]) => ({ label, value: value.cost / value.count }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

export function workflowComposition(events: UsageEvent[]) {
  const workflows = new Map<string, { runs: Set<string>; tasks: Map<string, number> }>();
  for (const event of events) {
    if (event.status !== "success" || event.estimatedCostUsd == null) continue;
    const current = workflows.get(event.workflow) ?? { runs: new Set<string>(), tasks: new Map<string, number>() };
    current.runs.add(event.traceId ?? event.externalEventId);
    current.tasks.set(event.task, (current.tasks.get(event.task) ?? 0) + event.estimatedCostUsd);
    workflows.set(event.workflow, current);
  }
  return Object.fromEntries([...workflows].map(([workflow, value]) => [
    workflow,
    [...value.tasks].map(([label, cost]) => ({ label, value: cost / value.runs.size }))
      .sort((a, b) => b.value - a.value),
  ]));
}

export function componentCosts(events: UsageEvent[], rates: RateDefinition[]) {
  const rateById = new Map(rates.map((rate) => [rate.id, rate]));
  const totals = new Map<string, number>();
  for (const event of events) {
    if (!event.rateVersionId) continue;
    const calculation = calculateCost({
      inputTokens: event.inputTokens,
      cachedInputTokens: event.cachedInputTokens,
      outputTokens: event.outputTokens,
      reasoningTokens: event.reasoningTokens,
      toolCalls: event.toolCalls,
      pageCount: event.pageCount,
      searchCount: event.searchCount,
      creditCount: event.creditCount,
      browserMinutes: event.browserMinutes,
    }, rateById.get(event.rateVersionId) ?? null, null);
    for (const component of calculation.components) {
      totals.set(component.type, (totals.get(component.type) ?? 0) + component.cost);
    }
  }
  return [...totals].map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export function dailySpend(events: UsageEvent[], now: Date) {
  const period = periodFor(now);
  return Array.from({ length: period.elapsedDays }, (_, index) => {
    const day = index + 1;
    const value = events
      .filter((event) => new Date(event.timestamp).getUTCDate() === day)
      .reduce((sum, event) => sum + (event.estimatedCostUsd ?? 0), 0);
    return { label: `${day} ${period.shortMonth}`, value };
  });
}

export function nextBudgetThreshold(spend: number, budget: Budget | null) {
  if (!budget || budget.amount <= 0) return null;
  const percent = spend / budget.amount * 100;
  const threshold = [...budget.thresholds].sort((a, b) => a - b).find((item) => item > percent);
  return threshold == null ? null : { percent: threshold, amount: budget.amount * threshold / 100 };
}

export function relativeTime(value: string | null, now = new Date()) {
  if (!value) return "No data";
  const milliseconds = now.getTime() - new Date(value).getTime();
  if (!Number.isFinite(milliseconds)) return "Unknown";
  if (milliseconds < 0) return "In the future";
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function ageInDays(value: string, now = new Date()) {
  return Math.max(0, Math.floor((now.getTime() - new Date(`${value}T00:00:00Z`).getTime()) / 86_400_000));
}
