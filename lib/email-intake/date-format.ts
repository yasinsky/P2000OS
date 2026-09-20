const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * Format persisted timestamps identically during server rendering and browser
 * hydration. Using the runtime locale or timezone here makes client components
 * render different text on machines outside the server's locale.
 */
export function formatEmailTimestamp(value: string | null, missing = "Date not identified") {
  if (!value) return missing;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hours}:${minutes} UTC`;
}
