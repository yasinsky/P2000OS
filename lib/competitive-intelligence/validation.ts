import type {
  CiCompany,
  CiCompanyProfile,
  CiCompanyProfileField,
} from "./types";
import { CiValidationError } from "./types";

const unsafeHostnames = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

const trackingQueryKeys = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
]);

function parseIpv4(hostname: string) {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return null;
  }
  const octets = parts.map(Number);
  if (octets.some((value) => value < 0 || value > 255)) return null;
  return octets;
}

export function isPrivateOrReservedIpv4(hostname: string) {
  const ip = parseIpv4(hostname);
  if (!ip) return false;
  const [a, b] = ip;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export function normalizePublicUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new CiValidationError("Enter a valid public URL.", "INVALID_URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CiValidationError(
      "Only public HTTP(S) URLs are supported.",
      "UNSUPPORTED_URL_SCHEME",
    );
  }
  if (url.username || url.password) {
    throw new CiValidationError(
      "URLs containing credentials are not allowed.",
      "URL_CREDENTIALS_BLOCKED",
    );
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    unsafeHostnames.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    isPrivateOrReservedIpv4(hostname) ||
    hostname.includes(":")
  ) {
    throw new CiValidationError(
      "Private, local, reserved, and literal IPv6 destinations are blocked.",
      "PRIVATE_DESTINATION_BLOCKED",
    );
  }
  url.hostname = hostname;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_") || trackingQueryKeys.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  if (
    (url.protocol === "https:" && url.port === "443") ||
    (url.protocol === "http:" && url.port === "80")
  ) {
    url.port = "";
  }
  return url.toString();
}

export function slugifyCompany(value: string) {
  const slug = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  if (!slug) {
    throw new CiValidationError("Company name must contain letters or numbers.");
  }
  return slug;
}

export function boundedText(
  value: unknown,
  label: string,
  options: { required?: boolean; max?: number } = {},
) {
  const text = typeof value === "string" ? value.trim() : "";
  if (options.required && !text) {
    throw new CiValidationError(`${label} is required.`);
  }
  const max = options.max ?? 1_000;
  if (text.length > max) {
    throw new CiValidationError(`${label} must not exceed ${max} characters.`);
  }
  return text;
}

// HTML form fields arrive as "on"/"true"; JSON API callers send real booleans.
export function isTruthyFlag(value: unknown) {
  return value === true || value === 1 || value === "true" || value === "on" || value === "1";
}

export function stringList(value: unknown, maxItems = 20) {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  return [...new Set(
    values
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, maxItems),
  )];
}

const profileFields = [
  "name",
  "websiteUrl",
  "legalEntities",
  "productUrls",
  "socialUrls",
  "notes",
] as const satisfies readonly CiCompanyProfileField[];

export function companyProfile(company: CiCompany): CiCompanyProfile {
  return {
    name: company.name,
    websiteUrl: company.websiteUrl,
    legalEntities: [...company.legalEntities],
    productUrls: [...company.productUrls],
    socialUrls: [...company.socialUrls],
    notes: company.notes,
  };
}

export function normalizeCompanyProfile(
  input: Record<string, unknown>,
  current?: CiCompanyProfile,
): CiCompanyProfile {
  const source = (field: CiCompanyProfileField) =>
    Object.hasOwn(input, field) ? input[field] : current?.[field];
  const name = boundedText(source("name"), "Company name", {
    required: true,
    max: 160,
  });
  const website = boundedText(source("websiteUrl"), "Website", { max: 2_000 });
  return {
    name,
    websiteUrl: website ? normalizePublicUrl(website) : null,
    legalEntities: stringList(source("legalEntities"), 20),
    productUrls: stringList(source("productUrls"), 20).map(normalizePublicUrl),
    socialUrls: stringList(source("socialUrls"), 20).map(normalizePublicUrl),
    notes: boundedText(source("notes"), "Context", { max: 4_000 }) || null,
  };
}

export function hasCompanyProfileInput(input: Record<string, unknown>) {
  return profileFields.some((field) => Object.hasOwn(input, field));
}

export function nextUpdatedAt(now: Date, expectedUpdatedAt: string) {
  const current = new Date(expectedUpdatedAt).getTime();
  const proposed = now.getTime();
  return new Date(
    Number.isFinite(current) && proposed <= current ? current + 1 : proposed,
  ).toISOString();
}

export function isReviewedCompanyVersionCurrent(
  currentUpdatedAt: string,
  scanUpdatedAt: string,
  reviewedUpdatedAt: unknown,
) {
  const reviewed = typeof reviewedUpdatedAt === "string"
    ? reviewedUpdatedAt
    : scanUpdatedAt;
  return currentUpdatedAt === reviewed;
}

export function prepareCompanyProfileUpdate(
  company: CiCompany,
  input: Record<string, unknown>,
  now: Date,
) {
  const expectedUpdatedAt = boundedText(
    input.expectedUpdatedAt,
    "Expected company version",
    { required: true, max: 50 },
  );
  if (company.updatedAt !== expectedUpdatedAt) {
    throw new CiValidationError(
      "The company profile changed since this form was loaded. Refresh and try again.",
      "COMPANY_UPDATE_CONFLICT",
      409,
    );
  }
  const before = companyProfile(company);
  return {
    expectedUpdatedAt,
    before,
    after: normalizeCompanyProfile(input, before),
    updatedAt: nextUpdatedAt(now, expectedUpdatedAt),
  };
}

export function normalizeSuggestionValue(
  fieldName: CiCompanyProfileField,
  value: unknown,
): string | string[] {
  if (fieldName === "legalEntities") {
    const values = stringList(value, 20);
    if (!values.length) {
      throw new CiValidationError("A legal-entity suggestion cannot be empty.");
    }
    return values;
  }
  if (fieldName === "productUrls" || fieldName === "socialUrls") {
    const values = stringList(value, 20).map(normalizePublicUrl);
    if (!values.length) {
      throw new CiValidationError("A URL suggestion cannot be empty.");
    }
    return values;
  }
  if (fieldName === "name") {
    return boundedText(value, "Suggested company name", {
      required: true,
      max: 160,
    });
  }
  if (fieldName === "websiteUrl") {
    return normalizePublicUrl(
      boundedText(value, "Suggested website", { required: true, max: 2_000 }),
    );
  }
  return boundedText(value, "Suggested Context", {
    required: true,
    max: 4_000,
  });
}

export function mergeCompanyProfileSuggestion(
  profile: CiCompanyProfile,
  fieldName: CiCompanyProfileField,
  operation: "fill" | "add" | "replace",
  rawValue: unknown,
  // Explicit reviewer choice. Undefined preserves the original AI-decided operation
  // exactly (backward compatible); "add"/"overwrite" lets the reviewer choose to
  // extend existing content instead of replacing it, or vice versa.
  mergeModeOverride?: "add" | "overwrite",
): CiCompanyProfile {
  const value = normalizeSuggestionValue(fieldName, rawValue);
  const next: CiCompanyProfile = {
    ...profile,
    legalEntities: [...profile.legalEntities],
    productUrls: [...profile.productUrls],
    socialUrls: [...profile.socialUrls],
  };
  if (
    fieldName === "legalEntities" ||
    fieldName === "productUrls" ||
    fieldName === "socialUrls"
  ) {
    const incoming = value as string[];
    const overwrite = mergeModeOverride
      ? mergeModeOverride === "overwrite"
      : operation === "replace";
    next[fieldName] = overwrite
      ? incoming
      : [...new Set([...profile[fieldName], ...incoming])];
    return next;
  }
  if (mergeModeOverride === "add") {
    if (fieldName !== "notes") {
      throw new CiValidationError(
        "Only Context supports adding without overwriting.",
        "INVALID_MERGE_MODE",
      );
    }
    next.notes = profile.notes ? `${profile.notes}\n\n${value}` : (value as string);
    return next;
  }
  if (operation === "add") {
    throw new CiValidationError(
      "Scalar company fields cannot use the add operation.",
      "INVALID_SUGGESTION_OPERATION",
    );
  }
  if (operation === "fill" && profile[fieldName] && mergeModeOverride !== "overwrite") {
    return next;
  }
  if (fieldName === "websiteUrl") {
    next.websiteUrl = value as string;
  } else if (fieldName === "notes") {
    next.notes = value as string;
  } else {
    next.name = value as string;
  }
  return next;
}
