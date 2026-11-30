import { CiValidationError } from "./types";

/**
 * Events on the Context evolution timeline (PRD B, migration 0030). The controlled
 * vocabulary below mirrors the CHECK list in drizzle/0030_events.sql; the two must
 * change together.
 */

export const CI_EVENT_TYPES = [
  "release",
  "feature_announcement",
  "partnership",
  "m_and_a",
  "funding",
  "event_appearance",
  "leadership_change",
  "pricing_change",
  "regulation_published",
  "regulation_effective",
  "market_event",
  "other",
] as const;
export type CiEventType = (typeof CI_EVENT_TYPES)[number];

export const CI_EVENT_TYPE_LABELS: Record<CiEventType, string> = {
  release: "Release",
  feature_announcement: "Feature announcement",
  partnership: "Partnership",
  m_and_a: "M&A",
  funding: "Funding",
  event_appearance: "Event appearance",
  leadership_change: "Leadership change",
  pricing_change: "Pricing change",
  regulation_published: "Regulation published",
  regulation_effective: "Regulation effective",
  market_event: "Market event",
  other: "Other",
};

/** Types that render in the market-context band rather than a company lane. */
export const CI_MARKET_EVENT_TYPES: readonly CiEventType[] = ["market_event", "regulation_published", "regulation_effective"];

export const CI_APPEARANCE_ROLES = ["sponsor", "keynote", "attendee"] as const;
export type CiAppearanceRole = (typeof CI_APPEARANCE_ROLES)[number];

export const CI_EVENT_STATES = ["proposed", "accepted", "rejected"] as const;
export type CiEventState = (typeof CI_EVENT_STATES)[number];
export type CiEventOrigin = "extracted" | "manual";
export type CiDatePrecision = "day" | "month";

export const CI_EVENT_DESCRIPTION_MAX = 140;
export const CI_EVENT_CONTEXT_MAX = 2_000;
export const CI_EVENT_NOTE_MAX = 1_000;

export interface CiEventCitation {
  evidenceId: string;
  excerpt: string;
  evidenceSpanId: string | null;
  evidenceTitle: string | null;
  sourceUrl: string | null;
  publishedAt: string | null;
  retrievedAt: string | null;
}

/** One date an event states, with a plain label such as "Consultation opens" or "Deadline". */
export interface CiEventDate {
  label: string;
  date: string;
  datePrecision: CiDatePrecision;
}

export const CI_EVENT_DATE_LABEL_MAX = 80;
export const CI_EVENT_MAX_DATES = 8;

export interface CiEvent {
  id: string;
  companyId: string;
  companyName: string;
  companyCategory: "competitor" | "industry_governance";
  companyIsSelf: boolean;
  companyArchived: boolean;
  eventDate: string;
  datePrecision: CiDatePrecision;
  eventType: CiEventType;
  appearanceRole: CiAppearanceRole | null;
  description: string;
  context: string | null;
  state: CiEventState;
  origin: CiEventOrigin;
  manualNote: string | null;
  sourceUrl: string | null;
  confidence: number | null;
  rationale: string | null;
  supersedesId: string | null;
  supersededById: string | null;
  /** "update": a similar claim was already stored well apart in time (see claim-key.ts). */
  relation: "new" | "update" | null;
  relatedEventId: string | null;
  operationId: string | null;
  taskId: string | null;
  schemaVersion: string | null;
  rejectionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
  citations: CiEventCitation[];
  /** Every stated date, headline date included. Empty for events stored before several dates existed. */
  dates: CiEventDate[];
}

export type CiEventInsert = Omit<
  CiEvent,
  "companyName" | "companyCategory" | "companyIsSelf" | "companyArchived" | "supersededById" | "citations" | "relation" | "relatedEventId" | "dates"
> & {
  citations: Array<Pick<CiEventCitation, "evidenceId" | "excerpt" | "evidenceSpanId">>;
  dates?: CiEventDate[];
  claimKey?: string | null;
  relation?: CiEvent["relation"];
  relatedEventId?: string | null;
};

export function isEventType(value: unknown): value is CiEventType {
  return typeof value === "string" && (CI_EVENT_TYPES as readonly string[]).includes(value);
}

export function isMarketEvent(event: Pick<CiEvent, "eventType" | "companyCategory">) {
  return event.companyCategory === "industry_governance" || CI_MARKET_EVENT_TYPES.includes(event.eventType);
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;

function validCalendarDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Normalizes an event date. Month precision accepts `YYYY-MM` or a full date and is
 * stored as the first of the month; day precision needs a real calendar date.
 * Returns null for anything else.
 */
export function normalizeEventDate(value: unknown, precision: CiDatePrecision): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const day = DAY.exec(raw);
  const month = MONTH.exec(raw);
  if (precision === "month") {
    const [year, monthNumber] = day ? [Number(day[1]), Number(day[2])] : month ? [Number(month[1]), Number(month[2])] : [NaN, NaN];
    if (!validCalendarDate(year, monthNumber, 1) || year < 1900 || year > 2200) return null;
    return `${String(year).padStart(4, "0")}-${String(monthNumber).padStart(2, "0")}-01`;
  }
  if (!day) return null;
  const [year, monthNumber, dayNumber] = [Number(day[1]), Number(day[2]), Number(day[3])];
  if (!validCalendarDate(year, monthNumber, dayNumber) || year < 1900 || year > 2200) return null;
  return raw;
}

export function formatEventDate(event: Pick<CiEvent, "eventDate" | "datePrecision">) {
  const date = new Date(`${event.eventDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return event.eventDate;
  return new Intl.DateTimeFormat("en-GB", {
    day: event.datePrecision === "day" ? "numeric" : undefined,
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function text(value: unknown, label: string, options: { required?: boolean; max: number }) {
  if (value == null || value === "") {
    if (options.required) throw new CiValidationError(`${label} is required.`, "EVENT_FIELD_REQUIRED");
    return null;
  }
  if (typeof value !== "string") throw new CiValidationError(`${label} must be text.`, "EVENT_FIELD_INVALID");
  const trimmed = value.trim().replace(/[ \t]+/g, " ");
  if (!trimmed) {
    if (options.required) throw new CiValidationError(`${label} is required.`, "EVENT_FIELD_REQUIRED");
    return null;
  }
  if (trimmed.length > options.max) {
    throw new CiValidationError(`${label} must be at most ${options.max} characters.`, "EVENT_FIELD_TOO_LONG");
  }
  return trimmed;
}

export interface ManualEventInput {
  eventDate: string;
  datePrecision: CiDatePrecision;
  eventType: CiEventType;
  appearanceRole: CiAppearanceRole | null;
  description: string;
  context: string | null;
  manualNote: string;
  sourceUrl: string | null;
  quote: string | null;
}

/** Validates the manual event form. Every manual event needs a note: no event exists without provenance. */
export function parseManualEventInput(input: Record<string, unknown>): ManualEventInput {
  const datePrecision: CiDatePrecision = input.datePrecision === "month" ? "month" : "day";
  const eventDate = normalizeEventDate(input.eventDate, datePrecision);
  if (!eventDate) {
    throw new CiValidationError(
      datePrecision === "month" ? "Enter the month as YYYY-MM." : "Enter a real date as YYYY-MM-DD.",
      "EVENT_DATE_INVALID",
    );
  }
  if (!isEventType(input.eventType)) {
    throw new CiValidationError("Choose an event type from the list.", "EVENT_TYPE_INVALID");
  }
  const role = input.appearanceRole;
  const appearanceRole = input.eventType === "event_appearance" && typeof role === "string" && (CI_APPEARANCE_ROLES as readonly string[]).includes(role)
    ? role as CiAppearanceRole
    : null;
  const sourceUrl = text(input.sourceUrl, "Source URL", { max: 2_000 });
  return {
    eventDate,
    datePrecision,
    eventType: input.eventType,
    appearanceRole,
    description: text(input.description, "Description", { required: true, max: CI_EVENT_DESCRIPTION_MAX })!,
    context: text(input.context, "Context", { max: CI_EVENT_CONTEXT_MAX }),
    manualNote: text(input.manualNote, "Note on where this comes from", { required: true, max: CI_EVENT_NOTE_MAX })!,
    sourceUrl,
    quote: text(input.quote, "Quote from the source", { max: 700 }),
  };
}
