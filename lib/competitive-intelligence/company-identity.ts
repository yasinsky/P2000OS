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
  /** Other organisations share the name: a name alone does not say a text is about this company. */
  nameShared?: boolean;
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

/**
 * Whether a text carries something beyond the name that ties it to this company: one of its own domains, written anywhere in it
 * (a link, an address, a footer). A shared name is not enough on its own; its domain is. Read from the raw text, because the prose
 * view drops domains.
 */
export function carriesOwnDomain(company: CompanyIdentityInput, text: string): boolean {
  const lowered = text.toLowerCase();
  return companyIdentity(company).hosts.some((host) => lowered.includes(host));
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

/**
 * The words a person wrote, without the envelope the text travelled in: addresses, links, domains, mail header lines
 * (From, To, Subject...) and delivery footers ("sent to...", "unsubscribe"). A forwarded newsletter carries the forwarder's
 * and the recipient's own domain in that envelope; matching a company name there says who forwarded the mail, not what it says.
 */
const HEADER_LINE = /^[\s>*_#-]*(from|to|cc|bcc|reply-to|sender|date|sent|subject|received|return-path|delivered-to|message-id)\s*:?\**\s*:/i;
const FOOTER_LINE = /\b(sent to|you are receiving|you received this|unsubscribe|manage (your )?(email )?preferences|view (this )?(email )?in (your )?browser|forwarded message|this email was sent)\b/i;
/**
 * A sender's signature: everything after a lone "--" line, when what follows is short enough to be a signature (a name, a
 * title, an office address) and not the rest of an article. It is the forwarder's own words, so a company named there is not a mention.
 */
const SIGNATURE_DELIMITER = /^\s*--\s*$/;
const SIGNATURE_MAX_LINES = 25;
const SIGNATURE_MAX_CHARS = 1200;
function withoutSignature(lines: string[]): string[] {
  const at = lines.findIndex((line, index) => SIGNATURE_DELIMITER.test(line) && index > 0);
  if (at < 0) return lines;
  const tail = lines.slice(at + 1);
  return tail.length <= SIGNATURE_MAX_LINES && tail.join("\n").length <= SIGNATURE_MAX_CHARS ? lines.slice(0, at) : lines;
}

export function proseOf(text: string): string {
  return withoutSignature(text.split(/\r?\n/))
    .filter((line) => !HEADER_LINE.test(line) && !FOOTER_LINE.test(line))
    .join("\n")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, " ")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|se|net|org|io|co|ai|app|dev|eu|de|uk|no|fi|dk|zone|cloud|info|biz)\b(?:\/\S*)?/gi, " ");
}

/** The sentence around the first whole-word use of any of the names in the prose, trimmed for a list. Null when none. */
export function excerptNaming(text: string, names: readonly string[], max = 220): { excerpt: string; matched: string } | null {
  const prose = proseOf(text).replace(/[ \t]+/g, " ");
  const sentences = prose.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
  for (const sentence of sentences) {
    const haystack = ` ${nameKey(sentence)} `;
    for (const name of names) {
      const key = nameKey(name);
      if (key.length >= 3 && haystack.includes(` ${key} `)) {
        return { excerpt: sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence, matched: name };
      }
    }
  }
  return null;
}

/** Whether the text names the company by any of its names, as whole words. */
export function namesCompany(company: CompanyIdentityInput, text: string): boolean {
  const haystack = ` ${nameKey(proseOf(text))} `;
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

/** The values entries may arrive as: a list, or one text holding several. */
const entries = (value: unknown, separators: RegExp): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : typeof value === "string" ? [value] : []).flatMap((item) => item.split(separators));

/**
 * What a save of the identity changes. A field the request leaves out keeps its current value, so one control can change
 * one thing (the shared-name flag) without wiping the names and domains. Rejected holds what was not a domain.
 */
export function applyIdentityPatch(
  current: { aliases: string[]; ownedDomains: string[]; nameShared: boolean },
  body: Record<string, unknown>,
): { aliases: string[]; ownedDomains: string[]; nameShared: boolean; rejected: string[] } {
  const domains = "ownedDomains" in body ? parseOwnedDomains(entries(body.ownedDomains, /\r?\n|[,;]/)) : { domains: current.ownedDomains, rejected: [] as string[] };
  return {
    aliases: "aliases" in body ? parseAliases(entries(body.aliases, /\r?\n/)) : current.aliases,
    ownedDomains: domains.domains,
    nameShared: typeof body.nameShared === "boolean" ? body.nameShared : current.nameShared,
    rejected: domains.rejected,
  };
}
