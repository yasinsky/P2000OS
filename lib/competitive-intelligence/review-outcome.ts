// What a review decision will do, in words. Shown live on each card so Accept / Edit / Reject
// and the "same signal?" question read as one choice, not two unrelated controls.

export type ReviewChoice = "accept" | "edit" | "reject" | undefined;

export type ReviewOutcome = {
  tone: "idle" | "add" | "link" | "skip" | "blocked";
  headline: string;
  detail: string;
};

export function signalOutcome(input: { decision: ReviewChoice; hasMatch: boolean; match: "same" | "new" | "update" | undefined }): ReviewOutcome {
  const { decision, hasMatch, match } = input;
  if (!decision) return { tone: "idle", headline: "Not reviewed yet", detail: "Choose Accept, Edit or Reject. Nothing changes until you press Apply review." };
  if (decision === "reject") return { tone: "skip", headline: "Rejected: not added", detail: "This suggestion is not saved as a signal. The decision and your reason are kept in history." };
  const wording = decision === "edit" ? "your edited wording" : "this wording";
  if (!hasMatch) return { tone: "add", headline: "Creates a new signal", detail: `A new signal is saved with ${wording}, linked to the evidence below.` };
  if (match === "same") return { tone: "link", headline: "Joins the existing signal", detail: "The evidence below is added as another occurrence of the signal you already have. No new signal is created." };
  if (match === "update") return { tone: "link", headline: "Updates the existing signal", detail: `The signal you already have takes ${wording}, keeps its old wording as history, and gains the evidence below. No second signal is created.` };
  if (match === "new") return { tone: "add", headline: "Creates a separate signal", detail: `A new signal is saved with ${wording}. The existing one stays as it is.` };
  return { tone: "blocked", headline: "One more choice needed", detail: "Say whether this is the same signal as the existing one or a separate signal." };
}

export function eventOutcome(input: { decision: ReviewChoice; when: string }): ReviewOutcome {
  const { decision, when } = input;
  if (!decision) return { tone: "idle", headline: "Not reviewed yet", detail: "Choose Accept, Edit or Reject. Nothing changes until you press Apply review." };
  if (decision === "reject") return { tone: "skip", headline: "Rejected: not on the Timeline", detail: "The decision and your reason are kept in history." };
  return { tone: "add", headline: `Adds an event on ${when}`, detail: `It appears on the timeline with ${decision === "edit" ? "your edited wording" : "this wording"}, linked to the evidence below.` };
}

export type ReviewTally = { accept: number; edit: number; reject: number; open: number };

export function tallyDecisions(ids: string[], decisions: Record<string, ReviewChoice>): ReviewTally {
  const tally: ReviewTally = { accept: 0, edit: 0, reject: 0, open: 0 };
  for (const id of ids) {
    const decision = decisions[id];
    if (decision) tally[decision] += 1;
    else tally.open += 1;
  }
  return tally;
}

/** "3 accepted, 1 edited, 1 rejected" for the confirmation message. */
export function describeTally(tally: ReviewTally): string {
  const parts = [
    tally.accept ? `${tally.accept} accepted` : "",
    tally.edit ? `${tally.edit} edited` : "",
    tally.reject ? `${tally.reject} rejected` : "",
  ].filter(Boolean);
  return parts.join(", ") || "nothing changed";
}

/** Items that still block Apply: no decision, no rejection reason, or an unanswered match question. */
export function blockingItems(input: {
  ids: string[];
  decisions: Record<string, ReviewChoice>;
  reasons: Record<string, string | undefined>;
  needsMatch?: Set<string>;
  matches?: Record<string, "same" | "new" | "update" | undefined>;
}): string[] {
  return input.ids.filter((id) => {
    const decision = input.decisions[id];
    if (!decision) return true;
    if (decision === "reject") return !input.reasons[id];
    return Boolean(input.needsMatch?.has(id)) && !input.matches?.[id];
  });
}

export type ReviewItemStatus = "todo" | "needs_match" | "needs_reason" | "done";

/** Where one item stands, so each row can say what it is still waiting for. */
export function itemStatus(input: {
  decision: ReviewChoice;
  reason: string | undefined;
  needsMatch: boolean;
  match: "same" | "new" | "update" | undefined;
}): ReviewItemStatus {
  if (!input.decision) return "todo";
  if (input.decision === "reject") return input.reason ? "done" : "needs_reason";
  return input.needsMatch && !input.match ? "needs_match" : "done";
}

/** "2 need a decision · 1 needs a same-signal answer" — exactly what still blocks Apply. */
export function describeBlocking(statuses: ReviewItemStatus[]): string {
  const count = (status: ReviewItemStatus) => statuses.filter((item) => item === status).length;
  const part = (n: number, what: string) => (n ? `${n} need${n === 1 ? "s" : ""} ${what}` : "");
  return [
    part(count("todo"), "a decision"),
    part(count("needs_match"), "a same-signal answer"),
    part(count("needs_reason"), "a rejection reason"),
  ].filter(Boolean).join(" · ");
}

/** The item to open after `afterId` is settled: the next one still blocking, wrapping to the first. */
export function nextOpenItem(ids: string[], blocking: string[], afterId: string): string | null {
  const index = ids.indexOf(afterId);
  return blocking.find((id) => ids.indexOf(id) > index) ?? blocking[0] ?? null;
}

export function factOutcome(input: { decision: ReviewChoice }): ReviewOutcome {
  const { decision } = input;
  if (!decision) return { tone: "idle", headline: "Not reviewed yet", detail: "Choose Accept, Edit or Reject. Nothing changes until you apply." };
  if (decision === "reject") return { tone: "skip", headline: "Rejected: not added", detail: "This fact is not saved to Company knowledge. The decision and your reason are kept in history." };
  return { tone: "add", headline: "Adds a company fact", detail: `It is saved to Company knowledge with ${decision === "edit" ? "your edited wording" : "this wording"}, linked to the evidence.` };
}

/** `mergeMode` is only set for list and Context fields, where a value can be added instead of replaced. */
export function fieldOutcome(input: { decision: ReviewChoice; fieldLabel: string; mergeMode?: "add" | "overwrite" }): ReviewOutcome {
  const { decision, fieldLabel, mergeMode } = input;
  if (!decision) return { tone: "idle", headline: "Not reviewed yet", detail: "Choose Accept, Edit or Reject. Nothing changes until you apply." };
  if (decision === "reject") return { tone: "skip", headline: "Rejected: profile stays as it is", detail: "The suggestion is not applied. The decision and your reason are kept in history." };
  const headline = mergeMode === "add" ? `Adds to ${fieldLabel}` : mergeMode === "overwrite" ? `Replaces ${fieldLabel}` : `Updates ${fieldLabel}`;
  return { tone: "add", headline, detail: `The profile gets a new revision with ${decision === "edit" ? "your edited value" : "the proposed value"}; the previous one stays in history.` };
}
