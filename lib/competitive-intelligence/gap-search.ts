import { acquirePublicDocument } from "./collection";
import { normalizePublicUrl } from "./validation";
import { CiValidationError, type CiCompany } from "./types";
import { SearchDiscoveryError, type CompanySearchDiscoverer } from "./search-discovery";

export type GapSearchResults = {
  companyId: string;
  companyName: string;
  question: string;
  searchedAt: string;
  provider: string;
  sources: { url: string; title: string }[];
};

export type ReadingCaptureDraft = {
  companyId: string;
  title: string;
  content: string;
  originalUrl: string;
  retrievedAt: string;
};

export async function searchEvidenceGap(
  question: string,
  company: Pick<CiCompany, "id" | "name" | "websiteUrl">,
  dependencies: { discover: CompanySearchDiscoverer; now?: () => Date; id?: () => string },
): Promise<GapSearchResults> {
  if (!question.trim() || question.length > 300) throw new CiValidationError("Use a public search question of up to 300 characters.", "SEARCH_QUESTION_INVALID", 400);
  if (!company.websiteUrl) throw new CiValidationError("Add a website to this company before searching.", "SEARCH_WEBSITE_REQUIRED", 400);
  const id = dependencies.id ?? (() => crypto.randomUUID());
  let result;
  try {
    result = await dependencies.discover({
      companyName: company.name, websiteUrl: normalizePublicUrl(company.websiteUrl), topics: [question.trim()],
      telemetryContext: { scanId: `evidence-gap-${id()}`, traceId: id(), externalEventId: id(), workflowId: "ci-evidence-gap-search" },
    });
  } catch (error) {
    if (error instanceof SearchDiscoveryError) {
      throw new CiValidationError(`${error.message} Nothing was captured. Edit the question or retry.`, error.code, 502);
    }
    throw error;
  }
  const sources = [...new Map(result.citations.map((source) => {
    const url = normalizePublicUrl(source.url);
    return [url, { url, title: source.title }];
  })).values()].slice(0, 12);
  return {
    companyId: company.id, companyName: company.name, question: question.trim(),
    searchedAt: (dependencies.now ?? (() => new Date()))().toISOString(),
    provider: result.providerId, sources,
  };
}

export async function prepareReadingCapture(
  url: string, companyId: string,
  dependencies: { acquire?: typeof acquirePublicDocument; now?: () => Date } = {},
): Promise<ReadingCaptureDraft> {
  // Direct collection never silently spends rendering credits. Existing robots,
  // redirect, content-type, size and public-URL guards apply before review.
  const document = await (dependencies.acquire ?? acquirePublicDocument)(normalizePublicUrl(url), { renderer: null });
  if (document.status !== "captured" || !document.normalizedContent.trim()) {
    throw new CiValidationError("This page did not provide readable text. Nothing was captured; try another source or upload it manually.", "SEARCH_SOURCE_EMPTY", 422);
  }
  return {
    companyId, title: document.title, content: document.normalizedContent,
    originalUrl: document.finalUrl,
    retrievedAt: (dependencies.now ?? (() => new Date()))().toISOString(),
  };
}
