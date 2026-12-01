/**
 * Discovery workstream lifecycle. Pure: states, the actions that move between them, and which
 * states count as covered or as waiting for a person. Persistence is in repository.ts.
 */

export const DISCOVERY_LANES = ["release_notes", "customer_cases", "gated_downloads"] as const;
export type DiscoveryLane = (typeof DISCOVERY_LANES)[number];

export const DISCOVERY_LANE_LABELS: Record<DiscoveryLane, string> = {
  release_notes: "Release notes",
  customer_cases: "Customer stories",
  gated_downloads: "Downloadable content",
};

export const DISCOVERY_STATES = [
  "proposed", "awaiting_confirm", "monitoring", "awaiting_manual", "awaiting_file",
  "done", "dismissed", "snoozed", "stale", "failed",
] as const;
export type DiscoveryState = (typeof DISCOVERY_STATES)[number];

export const DISCOVERY_ORIGINS = ["onboarding", "on_demand", "monthly", "slack"] as const;
export type DiscoveryOrigin = (typeof DISCOVERY_ORIGINS)[number];

export const DISMISS_REASONS = ["excluded_by_user", "not_published"] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

export const DISCOVERY_STATE_LABELS: Record<DiscoveryState, string> = {
  proposed: "Looking",
  awaiting_confirm: "Confirm what was found",
  monitoring: "Monitored",
  awaiting_manual: "Needs a sign-up",
  awaiting_file: "Waiting for the file",
  done: "Done",
  dismissed: "Excluded",
  snoozed: "Snoozed",
  stale: "Out of date",
  failed: "Needs attention",
};

export type DiscoveryAction =
  | "propose" | "confirm_monitor" | "confirm_manual" | "mail_arrived" | "complete"
  | "dismiss" | "snooze" | "reopen" | "mark_stale" | "fail" | "retry";

type Transition = { from: readonly DiscoveryState[]; to: DiscoveryState };

const ACTIVE: readonly DiscoveryState[] = ["proposed", "awaiting_confirm", "monitoring", "awaiting_manual", "awaiting_file", "stale", "failed"];

const TRANSITIONS: Record<DiscoveryAction, Transition> = {
  propose: { from: ["proposed", "awaiting_confirm", "stale", "failed", "snoozed", "dismissed", "done", "monitoring"], to: "awaiting_confirm" },
  confirm_monitor: { from: ["awaiting_confirm"], to: "monitoring" },
  confirm_manual: { from: ["awaiting_confirm", "awaiting_file"], to: "awaiting_manual" },
  mail_arrived: { from: ["awaiting_manual"], to: "awaiting_file" },
  complete: { from: ["awaiting_manual", "awaiting_file", "awaiting_confirm", "monitoring"], to: "done" },
  dismiss: { from: ACTIVE, to: "dismissed" },
  snooze: { from: ["awaiting_confirm", "awaiting_manual", "awaiting_file", "stale", "failed"], to: "snoozed" },
  reopen: { from: ["dismissed", "snoozed", "done", "stale", "failed"], to: "awaiting_confirm" },
  mark_stale: { from: ["monitoring", "awaiting_manual", "awaiting_file", "done"], to: "stale" },
  fail: { from: ["proposed", "awaiting_confirm", "awaiting_manual", "awaiting_file", "monitoring"], to: "failed" },
  retry: { from: ["failed"], to: "proposed" },
};

export function nextState(from: DiscoveryState, action: DiscoveryAction): DiscoveryState | null {
  const transition = TRANSITIONS[action];
  return transition.from.includes(from) ? transition.to : null;
}

/** The person has something to do (or to look at). These are the states the Issue Center lists. */
export const WAITING_STATES: readonly DiscoveryState[] = ["awaiting_confirm", "awaiting_manual", "awaiting_file", "stale", "failed"];

export function isWaiting(state: DiscoveryState): boolean {
  return WAITING_STATES.includes(state);
}

/**
 * Covered means no nudge is needed: the lane is monitored, finished, or the person decided to leave it out.
 * A dismissed lane is a decision, not a gap.
 */
export function isCovered(state: DiscoveryState): boolean {
  return state === "monitoring" || state === "done" || state === "dismissed";
}

/** A manual step waiting longer than this surfaces once as out of date. */
export const MANUAL_STALE_DAYS = 30;
/** How long a snooze lasts. */
export const SNOOZE_DAYS = 30;

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString();
}

export function manualStepIsStale(state: DiscoveryState, updatedAt: string, now: string): boolean {
  return (state === "awaiting_manual" || state === "awaiting_file")
    && Date.parse(now) - Date.parse(updatedAt) > MANUAL_STALE_DAYS * 86_400_000;
}

/** Lanes a company still needs a decision on: no workstream, or one that is neither covered nor already waiting. */
export function lanesNeedingStart(existing: Array<{ lane: DiscoveryLane; state: DiscoveryState }>, applicable: readonly DiscoveryLane[] = DISCOVERY_LANES): DiscoveryLane[] {
  const byLane = new Map(existing.map((item) => [item.lane, item.state]));
  return applicable.filter((lane) => {
    const state = byLane.get(lane);
    return state === undefined || state === "snoozed" || state === "proposed";
  });
}
