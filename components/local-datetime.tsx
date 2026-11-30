"use client";

import { useSyncExternalStore } from "react";

const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
const subscribe = () => () => {};

/** A timestamp in the viewer's own time zone. The server renders UTC; the browser shows local time with its zone name. */
export function LocalDateTime({ value }: { value: string }) {
  const date = new Date(value);
  const valid = Number.isFinite(date.getTime());
  const local = useSyncExternalStore(
    subscribe,
    () => (valid ? new Intl.DateTimeFormat("en-GB", { ...options, timeZoneName: "short" }).format(date) : value),
    () => (valid ? `${new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(date)} UTC` : value),
  );
  if (!valid) return <>{value}</>;
  return <time dateTime={date.toISOString()} suppressHydrationWarning>{local}</time>;
}
