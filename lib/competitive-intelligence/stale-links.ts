/**
 * When a write succeeded but the follow-up link refresh failed, the API answers with
 * `linksStale: true`. The write stands; this tells the person what is out of date and where to retry
 * (Refresh links on the company page), instead of leaving the failure invisible.
 */
export function staleLinksNotice(endpoint: string, result: { linksStale?: unknown; [key: string]: unknown }) {
  if (result.linksStale !== true) return null;
  const companyId = /\/companies\/([^/?#]+)/.exec(endpoint)?.[1];
  return {
    message: "Saved, but links to products and partners could not be updated yet.",
    action: companyId ? { label: "Retry links", href: `/competitive-intelligence/companies/${companyId}#company-partners` } : undefined,
  };
}
