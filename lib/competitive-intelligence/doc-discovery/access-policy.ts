import { DOC_LIMITS, DocDiscoveryError, type EscalationLevel } from "./domain";

/**
 * Capable-scanning access policy: per-host escalation ladder, politeness, circuit
 * breaker, daily ceiling and `do not scan`. Every provider call goes through
 * `captureWithLadder`, which re-checks robots before each attempt at every level.
 */

export interface HostState {
  level: EscalationLevel;
  levelExpiresAt: number | null;
  consecutiveFailures: number;
  blockedUntil: number | null;
  lastRequestAt: number | null;
  dayKey: string;
  dayCount: number;
  doNotScan: boolean;
  /** Until when a person approved capturing this host without the robots check. */
  overrideUntil: number | null;
}

export interface HostLedger {
  get(host: string): Promise<HostState>;
  put(host: string, state: HostState): Promise<void>;
}

export const freshHostState = (): HostState => ({
  level: 0, levelExpiresAt: null, consecutiveFailures: 0, blockedUntil: null,
  lastRequestAt: null, dayKey: "", dayCount: 0, doNotScan: false, overrideUntil: null,
});

export class MemoryHostLedger implements HostLedger {
  private readonly states = new Map<string, HostState>();
  async get(host: string) { return { ...(this.states.get(host) ?? freshHostState()) }; }
  async put(host: string, state: HostState) { this.states.set(host, { ...state }); }
}

export interface EscalationEvent {
  host: string;
  from: EscalationLevel;
  to: EscalationLevel;
  reason: string;
  at: string;
}

export interface AccessPolicyDeps {
  ledger: HostLedger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onEscalation?: (event: EscalationEvent) => void | Promise<void>;
}

export class AccessPolicy {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(private readonly deps: AccessPolicyDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private dayKey() { return new Date(this.now()).toISOString().slice(0, 10); }

  async setDoNotScan(host: string, value: boolean) {
    const state = await this.deps.ledger.get(host);
    await this.deps.ledger.put(host, { ...state, doNotScan: value });
  }

  /** Always logged. Never called for regulators: their sources are public and need no override. */
  async setOverride(host: string, until: number | null) {
    const state = await this.deps.ledger.get(host);
    await this.deps.ledger.put(host, { ...state, overrideUntil: until });
    await this.escalated(host, state.level, state.level, until ? `override_approved_until_${new Date(until).toISOString()}` : "override_removed");
  }

  async hasOverride(host: string) {
    return ((await this.deps.ledger.get(host)).overrideUntil ?? 0) > this.now();
  }

  /** Throws when the host may not be contacted; otherwise waits out the politeness gap and counts the request. */
  async admit(host: string, options: { crawlDelayMs?: number } = {}): Promise<void> {
    const state = await this.deps.ledger.get(host);
    const now = this.now();
    if (state.doNotScan) throw new DocDiscoveryError(`${host} is set to do not scan.`, "HOST_DO_NOT_SCAN", 403);
    if (state.blockedUntil && state.blockedUntil > now) {
      throw new DocDiscoveryError(`${host} is blocked after repeated access failures; retry after the hold expires.`, "HOST_BLOCKED", 429);
    }
    const today = this.dayKey();
    const count = state.dayKey === today ? state.dayCount : 0;
    if (count >= DOC_LIMITS.hostDailyCeiling) {
      throw new DocDiscoveryError(`${host} reached the daily provider-request ceiling.`, "HOST_DAILY_CEILING", 429);
    }
    const gap = Math.max(DOC_LIMITS.minHostGapMs, options.crawlDelayMs ?? 0);
    if (state.lastRequestAt != null) {
      const wait = state.lastRequestAt + gap - now;
      if (wait > 0) await this.sleep(wait);
    }
    await this.deps.ledger.put(host, { ...state, dayKey: today, dayCount: count + 1, lastRequestAt: this.now() });
  }

  async startingLevel(host: string): Promise<EscalationLevel> {
    const state = await this.deps.ledger.get(host);
    return state.levelExpiresAt && state.levelExpiresAt > this.now() ? state.level : 0;
  }

  async recordSuccess(host: string, level: EscalationLevel) {
    const state = await this.deps.ledger.get(host);
    await this.deps.ledger.put(host, {
      ...state,
      consecutiveFailures: 0,
      level,
      levelExpiresAt: level > 0 ? this.now() + DOC_LIMITS.levelMemoryMs : null,
    });
  }

  /** Records a 403/429/5xx. Returns true when the circuit breaker tripped. */
  async recordFailure(host: string): Promise<boolean> {
    const state = await this.deps.ledger.get(host);
    const failures = state.consecutiveFailures + 1;
    const tripped = failures >= DOC_LIMITS.breakerThreshold;
    await this.deps.ledger.put(host, {
      ...state,
      consecutiveFailures: failures,
      blockedUntil: tripped ? this.now() + DOC_LIMITS.breakerHoldMs : state.blockedUntil,
    });
    return tripped;
  }

  async escalated(host: string, from: EscalationLevel, to: EscalationLevel, reason: string) {
    await this.deps.onEscalation?.({ host, from, to, reason, at: new Date(this.now()).toISOString() });
  }

  async backoff(ms: number) { await this.sleep(ms); }
}

export interface CaptureAttemptResult {
  httpStatus: number;
  body: string;
  retryAfterMs?: number | null;
}

const CHALLENGE_PATTERN = /(just a moment\.\.\.|attention required|cf-challenge|verify you are (?:a )?human|captcha|access denied|enable javascript and cookies)/i;

export function isChallengePage(body: string): boolean {
  return body.length < 20_000 && CHALLENGE_PATTERN.test(body);
}

export type BlockKind = "forbidden" | "rate_limited" | "challenge" | "server_error" | null;

export function classifyAttempt(result: Pick<CaptureAttemptResult, "httpStatus" | "body">): BlockKind {
  if (result.httpStatus === 403) return "forbidden";
  if (result.httpStatus === 429) return "rate_limited";
  if (result.httpStatus >= 500) return "server_error";
  if (result.httpStatus >= 200 && result.httpStatus < 300 && isChallengePage(result.body)) return "challenge";
  return null;
}

const MAX_BACKOFF_MS = 10_000;

/**
 * Runs one provider call with the ladder. Escalates only after a recorded concrete block
 * (403, a 429 that survives one back-off, or a detected challenge page), never
 * preemptively. 5xx counts toward the breaker but does not escalate. Robots is
 * evaluated before every attempt, at every level; a denial is terminal unless a person
 * approved an override for this host.
 */
export async function captureWithLadder<T extends CaptureAttemptResult>(input: {
  host: string;
  policy: AccessPolicy;
  /** Throws SourceAcquisitionError(ROBOTS_BLOCKED | ROBOTS_UNAVAILABLE) when the URL may not be fetched. */
  assertRobots: () => Promise<void>;
  attempt: (level: EscalationLevel) => Promise<T>;
  crawlDelayMs?: number;
}): Promise<{ result: T; level: EscalationLevel }> {
  const { host, policy } = input;
  let level = await policy.startingLevel(host);
  let retriedRateLimit = false;
  for (;;) {
    if (!await policy.hasOverride(host)) await input.assertRobots();
    await policy.admit(host, { crawlDelayMs: input.crawlDelayMs });
    const result = await input.attempt(level);
    const kind = classifyAttempt(result);
    if (!kind) {
      await policy.recordSuccess(host, level);
      return { result, level };
    }
    if (kind === "rate_limited" && !retriedRateLimit) {
      retriedRateLimit = true;
      await policy.backoff(Math.min(result.retryAfterMs ?? DOC_LIMITS.minHostGapMs * 2, MAX_BACKOFF_MS));
      continue;
    }
    const tripped = await policy.recordFailure(host);
    if (tripped) {
      throw new DocDiscoveryError(`${host} returned repeated access failures and is blocked for 24 hours.`, "HOST_BLOCKED", 429);
    }
    if (kind === "server_error") {
      throw new DocDiscoveryError(`${host} returned HTTP ${result.httpStatus}.`, "HOST_SERVER_ERROR", 502);
    }
    if (level >= 3) {
      throw new DocDiscoveryError(`${host} blocked automated access at every level.`, "HOST_ACCESS_BLOCKED", 403);
    }
    const next = (level + 1) as EscalationLevel;
    await policy.escalated(host, level, next, kind);
    level = next;
    retriedRateLimit = false;
  }
}

/** The one-time reviewer acknowledgement required before the first scan under this policy. */
export interface PolicyAcknowledgementStore {
  isAcknowledged(): Promise<boolean>;
}

export async function assertPolicyAcknowledged(store: PolicyAcknowledgementStore) {
  if (!(await store.isAcknowledged())) {
    throw new DocDiscoveryError(
      "A reviewer must acknowledge the capable-scanning policy before the first documentation scan.",
      "POLICY_ACKNOWLEDGEMENT_REQUIRED",
      412,
    );
  }
}
