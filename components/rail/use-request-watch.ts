"use client";

import { useEffect, useRef, useState } from "react";
import { WATCH_POLL_MS } from "../../lib/saved-request";

/**
 * Watches a saved request: reads its status when the component mounts (from the stored reference, so a
 * refresh recovers it) or when `watch(id)` is called, and again every few seconds while it runs.
 * `onStatus` gets every reading (null when it could not be read); `onSettled` runs once a request that
 * the server knows about is no longer running.
 */
export function useRequestWatch<T extends { status: string }>(args: {
  key: string; readStored: () => string | null; fetchStatus: (id: string) => Promise<T | null>;
  onStatus: (status: T | null) => void; onSettled?: () => void; enabled?: boolean;
}) {
  const [watching, setWatching] = useState<string | null>(null);
  const latest = useRef(args);
  useEffect(() => { latest.current = args; });
  const enabled = args.enabled ?? true;
  useEffect(() => {
    if (!enabled) return;
    const id = watching ?? latest.current.readStored();
    if (!id) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const result = await latest.current.fetchStatus(id);
      if (!live) return;
      latest.current.onStatus(result);
      if (result?.status === "running") timer = setTimeout(() => void tick(), WATCH_POLL_MS);
      else if (result && result.status !== "not_started") latest.current.onSettled?.();
    };
    void tick();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [watching, args.key, enabled]);
  return setWatching;
}
