import type {
  CiCompany,
  CiOrganisationCategory,
  CiTaxonomySlug,
} from "./types";
import { CiValidationError } from "./types";

/** Active caps per category: 10 competitors; regulators have their own cap of 5 (framework D5). */
export const CI_ACTIVE_ORGANISATION_LIMITS: Record<CiOrganisationCategory, number> = {
  competitor: 10,
  industry_governance: 5,
};

export function enforceActiveOrganisationLimit(
  category: CiOrganisationCategory,
  activeInCategory: number,
) {
  const limit = CI_ACTIVE_ORGANISATION_LIMITS[category];
  if (limit !== undefined && activeInCategory >= limit) {
    throw new CiValidationError(
      category === "competitor"
        ? `The portfolio supports up to ${limit} active competitors. Archive one before adding another.`
        : `The portfolio supports up to ${limit} active regulators and industry bodies. Archive one before adding another.`,
      "ACTIVE_COMPANY_LIMIT",
      409,
    );
  }
}

export function isBulkScanEligible(
  company: Pick<CiCompany, "status" | "scanState" | "websiteUrl">,
) {
  return company.status === "active" && company.scanState === "unscanned" && Boolean(company.websiteUrl);
}

export function latestSuccessfulUpdate(
  evidenceAt: string | null,
  successfulScanAt: string | null,
) {
  return [evidenceAt, successfulScanAt]
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;
}

export function usefulEvidenceCounts(
  category: CiOrganisationCategory,
  counts: Partial<Record<CiTaxonomySlug, number>>,
) {
  const priority: Record<CiOrganisationCategory, CiTaxonomySlug[]> = {
    competitor: ["product", "pricing", "partnership"],
    industry_governance: [
      "publication",
      "standards-guidance",
      "consultation",
      "regulatory-announcement",
      "affiliation",
      "related-entity",
      "event-deadline",
    ],
  };
  return priority[category]
    .map((slug) => ({ slug, count: counts[slug] ?? 0 }))
    .filter((item) => item.count > 0)
    .slice(0, 3);
}
