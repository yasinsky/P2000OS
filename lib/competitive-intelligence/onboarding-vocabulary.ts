import type { CiScanManifestEntry, CiSourceClass } from "./types";

/**
 * Onboarding vocabulary with no runtime dependencies, so client components can
 * import labels without pulling the scan pipeline into the browser bundle.
 */

export type CiManifestDecision = CiScanManifestEntry["decision"];
export const CI_MANIFEST_DECISIONS: readonly CiManifestDecision[] = [
  "monitor",
  "collect_once",
  "ignore",
  "needs_manual_access",
];

export const CI_DECISION_LABELS: Record<CiManifestDecision, string> = {
  monitor: "Enable manual capture",
  collect_once: "Collect once",
  ignore: "Ignore",
  needs_manual_access: "Needs manual access",
};

export type CiCoverageState = "found" | "not_found" | "needs_adapter" | "blocked";

/** The checklist rows, in the order the PRD lists them. */
export const CI_CHECKLIST_SOURCE_CLASSES: readonly CiSourceClass[] = [
  "corporate_website",
  "product_pages",
  "product_documentation",
  "support_site",
  "release_notes",
  "newsroom",
  "blog",
  "linkedin",
  "review_site",
  "youtube",
  "public_newsletter",
  "event_website",
  "careers",
];

export const CI_SOURCE_CLASS_LABELS: Record<CiSourceClass, string> = {
  corporate_website: "Website pages",
  product_pages: "Products",
  product_documentation: "Product documentation",
  blog: "Blog",
  release_notes: "Release notes",
  newsroom: "Newsroom & press",
  press_release_service: "Press release service",
  linkedin: "LinkedIn page",
  youtube: "Video channel",
  podcast_transcript: "Podcast transcripts",
  business_database: "Business database",
  web_archive: "Web archive",
  public_newsletter: "Public newsletter",
  event_website: "Events & webinars",
  careers: "Careers & hiring",
  review_site: "Review sites",
  support_site: "Support site",
};

/** What each class tells you, for the checklist row hint. */
export const CI_SOURCE_CLASS_HINTS: Partial<Record<CiSourceClass, string>> = {
  corporate_website: "Company, mission and vertical pages: who they are and who they sell to.",
  product_pages: "Product, solution, feature and pricing pages: what they sell and promise.",
  product_documentation: "How the product works.",
  support_site: "How the product works in practice.",
  release_notes: "Delivery history, one to two years back.",
  newsroom: "Announcements and press releases.",
  blog: "Positioning and thought leadership.",
  linkedin: "Detected only. LinkedIn is not crawled; read it yourself.",
  review_site: "G2, Capterra, Trustpilot, SourceForge.",
  youtube: "Detected only. A transcript adapter is future work.",
  public_newsletter: "Public newsletter archive.",
  event_website: "Events, webinars and conference appearances.",
};

export const CI_COVERAGE_STATE_LABELS: Record<CiCoverageState, string> = {
  found: "Found",
  not_found: "Not found",
  needs_adapter: "Needs adapter",
  blocked: "Blocked",
};

export function isManifestDecision(value: unknown): value is CiManifestDecision {
  return typeof value === "string" && (CI_MANIFEST_DECISIONS as readonly string[]).includes(value);
}

export const CI_DISCOVERY_METHODS = [
  "category_search",
  "comparison_search",
  "review_site",
  "own_site",
  "known_competitor",
  "business_database",
  "ai_suggestion",
] as const;
export type CiDiscoveryMethod = (typeof CI_DISCOVERY_METHODS)[number];

export const CI_DISCOVERY_METHOD_LABELS: Record<CiDiscoveryMethod, string> = {
  category_search: "Same product category",
  comparison_search: "Comparison search",
  review_site: "Review sites",
  own_site: "Your website",
  known_competitor: "Similar to one you named",
  business_database: "Business database",
  ai_suggestion: "AI suggestion, unverified",
};

/** Suggestions shown at once in step 3; dismissing one reveals the next ranked candidate. */
export const CI_COMPETITOR_VISIBLE_SUGGESTIONS = 8;
