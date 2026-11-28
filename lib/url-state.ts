/** Mirrors view state into the address bar without a navigation, so Back, reload and shared links restore it. */
export function setUrlParam(key: string, value: string | null) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (value === null || value === "") url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch { /* the address bar is a convenience; the view still works without it */ }
}
