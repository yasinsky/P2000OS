import { useSyncExternalStore } from "react";

// A per-browser boolean preference kept in localStorage. Reads are safe during
// SSR (always false) and when storage is blocked (stays false for the visit).
const listeners = new Set<() => void>();
const memory = new Map<string, boolean>();

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return memory.get(key) ?? false;
  }
}

export function useLocalFlag(key: string): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => read(key),
    () => false,
  );
  function set(next: boolean) {
    memory.set(key, next);
    try {
      window.localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // Not persisted; the in-memory value still applies for this visit.
    }
    listeners.forEach((listener) => listener());
  }
  return [value, set];
}
