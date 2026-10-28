/**
 * Per-host politeness shared by collection and source discovery: requests to one host
 * are serialised and spaced (default 2 s, or the site's robots Crawl-delay, capped).
 */
export const HOST_POLITENESS = {
  minHostIntervalMs: 2_000,
  maxCrawlDelayMs: 10_000,
} as const;

/** Crawl-delay for our agent (or `*`), in ms, capped so one site cannot stall a run. */
export function robotsCrawlDelayMs(robotsText: string, userAgent: string) {
  const agent = userAgent.toLowerCase().split(/[ /]/)[0];
  let applies = false;
  let specific: number | null = null;
  let general: number | null = null;
  let current: string[] = [];
  let seenRule = false;
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim().toLowerCase();
    if (field === "user-agent") {
      if (seenRule) { current = []; seenRule = false; }
      current.push(value);
      applies = current.includes("*") || current.some((entry) => entry !== "*" && agent.includes(entry));
      continue;
    }
    seenRule = true;
    if (field === "crawl-delay" && applies) {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds < 0) continue;
      if (current.some((entry) => entry !== "*" && agent.includes(entry))) specific = seconds;
      else general = seconds;
    }
  }
  const seconds = specific ?? general;
  return seconds === null ? null : Math.min(HOST_POLITENESS.maxCrawlDelayMs, Math.round(seconds * 1000));
}

/** Serial per-host spacing. `sleep` and `now` are injectable so tests need no real waiting. */
export function createHostThrottle(options: {
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
} = {}) {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const base = options.minIntervalMs ?? HOST_POLITENESS.minHostIntervalMs;
  const intervals = new Map<string, number>();
  const lastStart = new Map<string, number>();
  const tails = new Map<string, Promise<void>>();
  return {
    setInterval(host: string, ms: number) {
      intervals.set(host, Math.max(base, ms));
    },
    /** Resolves when it is polite to hit `host`; calls for one host are serialised. */
    async wait(host: string) {
      const previous = tails.get(host) ?? Promise.resolve();
      const turn = previous.then(async () => {
        const last = lastStart.get(host);
        const gap = intervals.get(host) ?? base;
        if (last !== undefined) {
          const remaining = last + gap - now();
          if (remaining > 0) await sleep(remaining);
        }
        lastStart.set(host, now());
      });
      tails.set(host, turn.catch(() => undefined));
      await turn;
    },
  };
}
