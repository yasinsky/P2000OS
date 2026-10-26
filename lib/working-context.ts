const UI_PATH = /^\/(?:dataset|exploration|context|personas(?:\/[\w-]+)*|competitive-intelligence\/(?:companies|evidence|insights|briefs)\/[\w-]+(?:\/briefing)?)\/?$/;
const DETAIL_PATH = /^\/(?:personas\/[\w-]+|competitive-intelligence\/(?:companies|evidence|insights|briefs)\/[\w-]+(?:\/briefing)?)\/?$/;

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
