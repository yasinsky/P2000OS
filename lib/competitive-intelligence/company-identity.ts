/**
 * Who a company is, for everything that attributes a page, a file, an email or a name to it. The name and website are not enough:
 * a company renames its brand, runs a product site on another domain, trades under a legal entity's name. A page on an old
 * brand's domain is the company's own page, and a file that names the old brand is about the company. Pure and client-safe.
 */

export interface CompanyIdentityInput {
  name: string;
  websiteUrl: string | null;
  legalEntities?: readonly string[];
  aliases?: readonly string[];
  ownedDomains?: readonly string[];
}

export interface CompanyIdentity {
  /** The name, other names, and legal-entity names, each once. The name comes first. */
  names: string[];
  /** Registrable domains the company owns: its website's and the others it declared. */
  hosts: string[];
}

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac"]);

/** "https://release-notes.ctrlprint.com/x" and "CtrlPrint.com" both give "ctrlprint.com". Null when it is not a host. */
export function registrableHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim();
  if (!text) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host.includes(".") || /[^a-z0-9.-]/.test(host)) return null;
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const tail = labels.slice(-2);
  return SECOND_LEVEL.has(tail[0]!) && tail[1]!.length === 2 ? labels.slice(-3).join(".") : tail.join(".");
}

const cleanName = (value: string) => value.replace(/\s+/g, " ").trim();

export function companyIdentity(company: CompanyIdentityInput): CompanyIdentity {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const value of [company.name, ...(company.aliases ?? []), ...(company.legalEntities ?? [])]) {
    const name = cleanName(value);
    const key = name.toLowerCase();
    if (name.length >= 2 && !seen.has(key)) { seen.add(key); names.push(name); }
  }
  const hosts = [...new Set([company.websiteUrl, ...(company.ownedDomains ?? [])].map(registrableHost).filter((host): host is string => host !== null))];
  return { names, hosts };
}

/** Whether a URL is on one of the company's own domains (or a subdomain of one). */
export function isOwnUrl(company: CompanyIdentityInput, url: string): boolean {
  const host = registrableHost(url);
  return host !== null && companyIdentity(company).hosts.includes(host);
}

/** The names with legal suffixes and punctuation dropped, so "CtrlPrint AB" and "CtrlPrint" are one name. */
export function nameKey(value: string): string {
  return value.toLowerCase().replace(/\b(inc|ltd|llc|gmbh|oy|ab|as|corp|corporation|company|software|group)\b\.?/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Whether the text names the company by any of its names, as whole words. */
export function namesCompany(company: CompanyIdentityInput, text: string): boolean {
  const haystack = ` ${nameKey(text)} `;
  return companyIdentity(company).names.some((name) => {
    const key = nameKey(name);
    return key.length >= 3 && haystack.includes(` ${key} `);
  });
}

/** Cleans what a person typed for "other domains": hosts only, no paths, each once, at most `limit`. Returns what was rejected too. */
export function parseOwnedDomains(values: readonly string[], limit = 10): { domains: string[]; rejected: string[] } {
  const domains: string[] = [];
  const rejected: string[] = [];
  for (const value of values) {
    if (!value.trim()) continue;
    const host = registrableHost(value);
    if (!host) rejected.push(value.trim());
    else if (!domains.includes(host) && domains.length < limit) domains.push(host);
  }
  return { domains, rejected };
}

/** Cleans what a person typed for "also known as". */
export function parseAliases(values: readonly string[], limit = 10): string[] {
  const aliases: string[] = [];
  for (const value of values) {
    const name = cleanName(value).slice(0, 120);
    if (name.length >= 2 && !aliases.some((other) => other.toLowerCase() === name.toLowerCase()) && aliases.length < limit) aliases.push(name);
  }
  return aliases;
}
