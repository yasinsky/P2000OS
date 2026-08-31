type MonitorValue = string | number | boolean | null | undefined;

type MonitorFields = Record<string, MonitorValue>;

const MONITOR_EVENT = "pmm_os.runtime";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

function write(level: "info" | "error", fields: MonitorFields) {
  const record = JSON.stringify({
    event: MONITOR_EVENT,
    timestamp: new Date().toISOString(),
    ...fields,
  });
  if (level === "error") console.error(record);
  else console.info(record);
}

export async function measureOperation<T>(
  kind: "page" | "endpoint" | "db_query",
  name: string,
  operation: () => Promise<T>,
  fields: MonitorFields = {},
): Promise<T> {
  const startedAt = performance.now();
  try {
    const result = await operation();
    write("info", {
      kind,
      name,
      status: "ok",
      duration_ms: Math.round((performance.now() - startedAt) * 100) / 100,
      ...fields,
    });
    return result;
  } catch (error) {
    write("error", {
      kind,
      name,
      status: "error",
      duration_ms: Math.round((performance.now() - startedAt) * 100) / 100,
      error: errorMessage(error),
      ...fields,
    });
    throw error;
  }
}

export function measureDbQuery<T>(name: string, query: () => Promise<T>) {
  return measureOperation("db_query", name, query);
}

// Non-throwing failure log for callers that must fail closed (return a safe
// fallback) instead of propagating the exception, e.g. shared-layout status
// lookups that must never take down an unrelated page render.
export function logFailure(kind: "page" | "endpoint" | "db_query" | "auth", name: string, error: unknown, fields: MonitorFields = {}) {
  write("error", { kind, name, status: "error", error: errorMessage(error), ...fields });
}

export function createTtlCache<T>(loader: () => Promise<T>, ttlMs: number) {
  let cached: { expiresAt: number; value: T } | null = null;
  let pending: Promise<T> | null = null;

  return async function cachedLoader() {
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.value;
    if (pending) return pending;

    pending = loader().then((value) => {
      cached = { value, expiresAt: Date.now() + ttlMs };
      return value;
    }).finally(() => {
      pending = null;
    });
    return pending;
  };
}
