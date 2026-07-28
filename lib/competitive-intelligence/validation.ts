import { CiValidationError } from "./types";

const unsafeHostnames = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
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

