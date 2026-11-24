/**
 * Turns the time phrases a statement carries ("last quarter", "Q2 2026", "since 2024", "by 2027")
 * into a dated interval, anchored to the date the statement was published. Rules only: a phrase
 * that is not understood, or that needs an anchor that is missing, resolves to null rather than a
 * guess. Intervals are whole days in UTC, `end` inclusive; `end` is null while a span is open.
 */

export interface TimeInterval {
  start: string | null;
  end: string | null;
  precision: "day" | "month" | "quarter" | "half" | "year";
  /** True when the phrase was relative to the anchor ("last quarter") rather than naming a date. */
  relative: boolean;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));
const monthEnd = (year: number, month: number) => utc(year, month + 1, 0);

function span(year: number, firstMonth: number, months: number, precision: TimeInterval["precision"], relative: boolean): TimeInterval {
  return { start: iso(utc(year, firstMonth, 1)), end: iso(monthEnd(year, firstMonth + months - 1)), precision, relative };
}

export function resolveTimePhrase(phrase: string, anchor: string | null): TimeInterval | null {
  const text = phrase.toLowerCase().replace(/\s+/g, " ").trim();
  const base = anchor && Number.isFinite(Date.parse(anchor)) ? new Date(Date.parse(anchor)) : null;
  const year = base?.getUTCFullYear();
  const month = base?.getUTCMonth();
  let match: RegExpExecArray | null;

  if ((match = /^q([1-4]) (\d{4})$/.exec(text))) return span(Number(match[2]), (Number(match[1]) - 1) * 3, 3, "quarter", false);
  if ((match = /^h([12]) (\d{4})$/.exec(text))) return span(Number(match[2]), (Number(match[1]) - 1) * 6, 6, "half", false);
  if ((match = /^(?:in )?(\d{4})$/.exec(text))) return span(Number(match[1]), 0, 12, "year", false);
  if ((match = new RegExp(`^(?:in )?(${MONTHS.join("|")}) (\\d{4})$`).exec(text))) return span(Number(match[2]), MONTHS.indexOf(match[1]), 1, "month", false);
  if ((match = /^since (\d{4})$/.exec(text))) return { start: `${match[1]}-01-01`, end: null, precision: "year", relative: false };
  if ((match = /^(?:by|until|before) (?:the end of )?(\d{4})$/.exec(text))) return { start: null, end: `${match[1]}-12-31`, precision: "year", relative: false };

  const M = MONTHS.join("|");
  const day = (y: number, m: number, d: number, relative = false): TimeInterval | null => {
    const date = utc(y, m, d);
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d) return null;
    return { start: iso(date), end: iso(date), precision: "day", relative };
  };
  if ((match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text))) return day(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if ((match = new RegExp(`^(\\d{1,2}) (${M}),? (\\d{4})$`).exec(text))) return day(Number(match[3]), MONTHS.indexOf(match[2]), Number(match[1]));
  if ((match = new RegExp(`^(${M}) (\\d{1,2}),? (\\d{4})$`).exec(text))) return day(Number(match[3]), MONTHS.indexOf(match[1]), Number(match[2]));
  if ((match = new RegExp(`^from (\\d{1,2}) (${M}) (\\d{4})$`).exec(text))) {
    const from = day(Number(match[3]), MONTHS.indexOf(match[2]), Number(match[1]));
    return from ? { ...from, end: null } : null;
  }
  if ((match = /^(\d{4}) onwards$/.exec(text))) return { start: `${match[1]}-01-01`, end: null, precision: "year", relative: false };
  // Financial years are read as calendar years: precise enough to place a statement in a window, never to order two.
  if ((match = /^(?:fy ?|(?:financial|fiscal) year |founded |in )(\d{4})$/.exec(text))) return span(Number(match[1]), 0, 12, "year", false);
  if ((match = /^(spring|summer|autumn|fall) (\d{4})$/.exec(text))) return span(Number(match[2]), { spring: 2, summer: 5, autumn: 8, fall: 8 }[match[1]]!, 3, "quarter", false);

  if (year === undefined || month === undefined) return null;
  const quarter = Math.floor(month / 3);
  if (text === "now" || text === "current" || text === "today") return day(year, month, base!.getUTCDate(), true);
  if ((match = new RegExp(`^(${M}) (\\d{1,2})$`).exec(text))) return day(year, MONTHS.indexOf(match[1]), Number(match[2]), true);
  if (text === "this year") return span(year, 0, 12, "year", true);
  if (text === "last year") return span(year - 1, 0, 12, "year", true);
  if (text === "next year") return span(year + 1, 0, 12, "year", true);
  if (text === "this quarter") return span(year, quarter * 3, 3, "quarter", true);
  if (text === "last quarter") return quarter === 0 ? span(year - 1, 9, 3, "quarter", true) : span(year, (quarter - 1) * 3, 3, "quarter", true);
  if (text === "next quarter") return quarter === 3 ? span(year + 1, 0, 3, "quarter", true) : span(year, (quarter + 1) * 3, 3, "quarter", true);
  if (text === "this month") return span(year, month, 1, "month", true);
  if (text === "last month") return month === 0 ? span(year - 1, 11, 1, "month", true) : span(year, month - 1, 1, "month", true);
  if ((match = /^(?:in the )?(?:last|past) (\d{1,2}) (months?|years?)$/.exec(text))) {
    const count = Number(match[1]) * (match[2].startsWith("year") ? 12 : 1);
    return { start: iso(utc(year, month - count, base!.getUTCDate())), end: iso(base!), precision: "day", relative: true };
  }
  return null;
}
