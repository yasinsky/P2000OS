import { legacyRegulatorsHref } from "../../../lib/regulators-view";

export function GET(request: Request) {
  const url = new URL(request.url);
  const params = Object.fromEntries([...url.searchParams.keys()].map((key) => [key, url.searchParams.get(key) ?? undefined]));
  return Response.redirect(new URL(legacyRegulatorsHref(params), url), 307);
}
