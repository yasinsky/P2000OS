// Removes direct identifiers from a CV before it is stored or sent to an AI provider. Deterministic
// and conservative: it targets contact details and the candidate's own name, and leaves employers,
// titles and dates, which are what a persona is built from.

export type Redaction = { text: string; count: number };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PROFILE_URL = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin\.com\/(?:in|pub)|xing\.com\/profile|github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com)\/[^\s)>\]]+/gi;
// At least 8 digits in total, so years, ranges and percentages survive.
const PHONE = /(?<![\w/.-])(?:\+|00)?\d[\d\s().-]{6,}\d(?![\w/-])/g;
const STREET = /\b\d{1,5}[a-z]?\s+(?:[A-ZÄÖÜ][\wäöüß'.-]*\s+){0,3}(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?|Drive|Dr\.?|Boulevard|Blvd\.?|Way|Close|Court|Square)\b|\b[A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|gasse|weg|platz|allee|ring|damm|laan|straat|gracht|kade|plein|singel|dreef|gatan|vägen|gade|vej|gata|veien)\s+\d{1,5}[a-z]?\b/g;
const LABELLED = /^(\s*(?:[-*]\s*)?(?:\*\*)?(?:date of birth|dob|born|birth ?date|geburtsdatum|nationality|marital status|address|adresse|home address)(?:\*\*)?\s*[:：]\s*).+$/gim;
const NAME_LABEL = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:name|full name|candidate)(?:\*\*)?\s*[:：]\s*(.+)$/im;
const NOT_A_NAME = /\b(curriculum|vitae|resume|résumé|lebenslauf|profile|cv|summary|experience|education|contact|linkedin|head|chief|director|manager|officer|lead|senior|junior|engineer|analyst|consultant|accountant|controller|president|founder)\b/i;

function looksLikeName(line: string) {
  const value = line.replace(/^#+\s*/, "").replace(/[*_]/g, "").trim();
  if (!value || value.length > 60 || NOT_A_NAME.test(value) || /[\d@:|/]/.test(value)) return null;
  const words = value.split(/\s+/);
  if (words.length < 2 || words.length > 4) return null;
  // Each word capitalised (allowing particles such as "van", "de", "von").
  const particle = /^(van|von|de|der|den|del|della|di|da|la|le|bin|al|ten|ter)$/i;
  return words.every((word) => particle.test(word) || /^\p{Lu}[\p{L}'.-]*$/u.test(word)) ? value : null;
}

function findName(text: string): string | null {
  const labelled = NAME_LABEL.exec(text)?.[1];
  if (labelled) { const name = looksLikeName(labelled); if (name) return name; }
  // A CV conventionally opens with the candidate's name; look only at the first few lines.
  for (const line of text.split("\n").map((value) => value.trim()).filter(Boolean).slice(0, 4)) {
    const name = looksLikeName(line);
    if (name) return name;
  }
  return null;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redactCv(input: string): Redaction {
  let count = 0;
  const swap = (pattern: RegExp, replacement: string | ((...groups: string[]) => string)) => (text: string) =>
    text.replace(pattern, (...match) => { count += 1; return typeof replacement === "string" ? replacement : replacement(...(match as string[])); });
  let text = input;
  const name = findName(text);
  if (name) {
    text = swap(new RegExp(escape(name).replace(/\s+/g, "\\s+"), "gi"), "[name removed]")(text);
    // The surname on its own (signatures, "Mr Smith"); first names are too often ordinary words.
    const surname = name.split(/\s+/).at(-1)!;
    if (surname.length >= 4) text = swap(new RegExp(`(?<![\\p{L}])${escape(surname)}(?![\\p{L}])`, "gu"), "[name removed]")(text);
  }
  text = swap(EMAIL, "[email removed]")(text);
  text = swap(PROFILE_URL, "[profile link removed]")(text);
  text = swap(LABELLED, (_match, label) => `${label}[removed]`)(text);
  text = swap(STREET, "[address removed]")(text);
  text = text.replace(PHONE, (match) => {
    if (match.replace(/\D/g, "").length < 8) return match;
    // "2015 - 2019" style ranges are years, not phone numbers.
    if (/^(19|20)\d{2}\s*[-–.]\s*(19|20)\d{2}$/.test(match.trim())) return match;
    count += 1;
    return "[phone removed]";
  });
  return { text, count };
}
