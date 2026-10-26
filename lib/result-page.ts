export type PageOptions = { limit?: number; offset?: number; companyIds?: string[] };
export type ResultPage<T> = { items: T[]; total: number; offset: number; limit: number };

export function pageOffset(value: string | string[] | undefined, limit: number): number {
  const page = Number(Array.isArray(value) ? value[0] : value);
  const offset = (page - 1) * limit;
  return Number.isSafeInteger(page) && page > 0 && Number.isSafeInteger(offset) ? offset : 0;
}

export function pageHref(href: string, key: string, offset: number, limit: number): string {
  const url = new URL(href, "https://workspace.invalid");
  if (offset > 0) url.searchParams.set(key, String(Math.floor(offset / limit) + 1));
  else url.searchParams.delete(key);
  return `${url.pathname}${url.search}`;
}

export function paramsHref(path: string, params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const item = Array.isArray(value) ? value[0] : value;
    if (item !== undefined) query.set(key, item);
  }
  return `${path}?${query}`;
}
