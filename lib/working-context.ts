const UI_PATH = /^\/(?:dataset|exploration|context|dashboards|settings|competitive-intelligence\/(?:issues|discovery|customer-stories)|personas(?:\/[\w-]+)*|competitive-intelligence\/(?:companies|evidence|insights|briefs)\/[\w-]+(?:\/briefing)?)\/?$/;
const DETAIL_PATH = /^\/(?:personas\/[\w-]+|competitive-intelligence\/(?:discovery|customer-stories)|competitive-intelligence\/(?:companies|evidence|insights|briefs)\/[\w-]+(?:\/briefing)?)\/?$/;

export function localViewHref(value: string | null): string | null {
  if (!value || value.length > 6000 || !value.startsWith("/") || /[\\\u0000-\u001f]/.test(value)) return null;
  const url = new URL(value, "https://workspace.invalid");
  if (url.origin !== "https://workspace.invalid" || !UI_PATH.test(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function workingContextHref(href: string, currentHref: string, back = false): string {
  const target = localViewHref(href);
  const current = localViewHref(currentHref);
  if (!target || !current) return href;
  const from = new URL(current, "https://workspace.invalid");
  if (back) {
    const saved = localViewHref(from.searchParams.get("returnTo"));
    if (saved) return saved;
  }
  const to = new URL(target, "https://workspace.invalid");
  const scope = from.searchParams.get("scope");
  if (scope && !to.searchParams.has("scope")) to.searchParams.set("scope", scope);
  if (from.searchParams.get("market") === "0" && !to.searchParams.has("market")) to.searchParams.set("market", "0");
  if (!back && DETAIL_PATH.test(to.pathname)) {
    const origin = to.pathname === from.pathname ? localViewHref(from.searchParams.get("returnTo")) : current;
    if (origin) to.searchParams.set("returnTo", origin);
  }
  return `${to.pathname}${to.search}${to.hash}`;
}

const RETURN_LABELS: Array<[RegExp, string]> = [
  [/^\/dataset$/, "Dataset"],
  [/^\/exploration$/, "Exploration"],
  [/^\/context$/, "Context"],
  [/^\/dashboards$/, "Dashboards"],
  [/^\/settings$/, "Settings"],
  [/^\/competitive-intelligence\/issues$/, "Issue Center"],
  [/^\/competitive-intelligence\/discovery$/, "Content discovery"],
  [/^\/competitive-intelligence\/customer-stories$/, "Customer stories"],
  [/^\/competitive-intelligence\/companies\/[\w-]+$/, "Company"],
  [/^\/competitive-intelligence\/evidence\/[\w-]+$/, "Evidence"],
  [/^\/personas(?:\/[\w-]+)*$/, "Personas"],
];
const TAB_LABELS: Record<string, string> = {
  files: "Files", companies: "Companies", regulators: "Regulators", signals: "Signals", evidence: "Evidence",
  dossier: "Dossier", dossiers: "Dossiers", changes: "Changes", documentation: "Documentation", timeline: "Timeline", overview: "Overview", assistant: "Ask", sources: "Sources", personas: "Personas",
};
/** A view inside a tab, named only for the tab that has it. */
const VIEW_LABELS: Record<string, Record<string, string>> = { sources: { coverage: "Coverage" } };

/** A human label for a resolved return destination, e.g. "Dataset · Files". */
export function returnLabel(href: string): string | null {
  const local = localViewHref(href);
  if (!local) return null;
  const url = new URL(local, "https://workspace.invalid");
  const base = RETURN_LABELS.find(([pattern]) => pattern.test(url.pathname.replace(/\/$/, "")))?.[1];
  if (!base) return null;
  const tab = TAB_LABELS[url.searchParams.get("tab") ?? ""];
  const view = VIEW_LABELS[url.searchParams.get("tab") ?? ""]?.[url.searchParams.get("view") ?? ""];
  return tab ? `${base} · ${tab}${view ? ` · ${view}` : ""}` : base;
}
