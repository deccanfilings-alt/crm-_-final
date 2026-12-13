/**
 * Compliance calendar: due-date rules (docs/work-assignment.md, "Compliance calendar").
 * Pure. Dates are India calendar days as YYYY-MM-DD.
 *
 * A rule says when each period's filing is legally due:
 *   monthly    period = a calendar month ("2026-11"), due on `day` of the
 *              month `months_after` later (GSTR-3B: 20th of next month).
 *              `by_month` changes one month (TDS: March is due 30 April).
 *   quarterly  period = a financial-year quarter (Q1 Apr-Jun ... Q4 Jan-Mar),
 *              due on `day` of the month `months_after` after the quarter's
 *              last month (QRMP GSTR-1: 13th of the next month).
 *              `by_quarter` changes one quarter (TDS return Q4: 31 May).
 *   yearly     period = a financial year ("FY2025-26"), due on fixed dates
 *              counted from the year it starts (ITR: 31 July, one year
 *              after FY start). Several dates = instalments (advance tax).
 * A day past the month's end means its last day (31 -> 30 June).
 */

export interface MonthlyRule {
  kind: "monthly";
  day: number;
  months_after: number;
  by_month?: Record<string, { day: number; months_after: number }>;
}

export interface QuarterlyRule {
  kind: "quarterly";
  day: number;
  months_after: number;
  by_quarter?: Partial<Record<"Q1" | "Q2" | "Q3" | "Q4", { day: number; months_after: number }>>;
}

export interface YearlyDate {
  label?: string;
  month: number;
  day: number;
  /** Year of the due date = FY start year + this (ITR for FY 25-26: 1 -> 2026). */
  years_after_fy_start: number;
}

export interface YearlyRule {
  kind: "yearly";
  dates: YearlyDate[];
}

export type ComplianceRule = MonthlyRule | QuarterlyRule | YearlyRule;

export interface Occurrence {
  /** Stable id of the period: "2026-11", "FY2026-27-Q3", "FY2025-26", "FY2026-27-1". */
  key: string;
  /** For people: "Nov 2026", "Q3 FY 26-27 (Oct–Dec 2026)", "FY 25-26 · 1st instalment". */
  label: string;
  /** Legal due date. */
  due: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const QUARTERS = ["Q1", "Q2", "Q3", "Q4"] as const;

// ── small date helpers (UTC on plain dates, so no time zone surprises) ─────
const pad = (n: number) => String(n).padStart(2, "0");

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The date for (year, month + add, day), with day capped to the month's end. */
export function dateOn(year: number, month: number, add: number, day: number): string {
  const idx = year * 12 + (month - 1) + add;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${pad(m)}-${pad(Math.min(day, lastDay(y, m)))}`;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

const fy = (start: number) => `${start}-${pad((start + 1) % 100)}`;
const fyShort = (start: number) => `${pad(start % 100)}-${pad((start + 1) % 100)}`;
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

// ── occurrences ──────────────────────────────────────────────────────────
/** Every period whose legal due date is from `from` to `to` (both included), soonest first. */
export function occurrencesBetween(rule: ComplianceRule, from: string, to: string): Occurrence[] {
  const fromY = Number(from.slice(0, 4));
  const toY = Number(to.slice(0, 4));
  const out: Occurrence[] = [];

  if (rule.kind === "monthly") {
    // Periods from two years before `from` cover any months_after up to 24.
    for (let idx = (fromY - 2) * 12; idx <= toY * 12 + 11; idx++) {
      const y = Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      const r = rule.by_month?.[String(m)] ?? rule;
      out.push({ key: `${y}-${pad(m)}`, label: `${MONTHS[m - 1]} ${y}`, due: dateOn(y, m, r.months_after, r.day) });
    }
  } else if (rule.kind === "quarterly") {
    for (let start = fromY - 3; start <= toY; start++) {
      QUARTERS.forEach((q, i) => {
        const firstMonth = 4 + i * 3; // 4, 7, 10, 13 (= Jan of the next year)
        const lastMonth = firstMonth + 2;
        const r = rule.by_quarter?.[q] ?? rule;
        const months = `${MONTHS[(firstMonth - 1) % 12]}–${MONTHS[(lastMonth - 1) % 12]}`;
        const year = start + (firstMonth > 12 ? 1 : 0);
        out.push({
          key: `FY${fy(start)}-${q}`,
          label: `${q} FY ${fyShort(start)} (${months} ${year})`,
          due: dateOn(start, lastMonth, r.months_after, r.day),
        });
      });
    }
  } else {
    const many = rule.dates.length > 1;
    for (let start = fromY - 3; start <= toY; start++) {
      rule.dates.forEach((d, i) => {
        out.push({
          key: many ? `FY${fy(start)}-${i + 1}` : `FY${fy(start)}`,
          label: `FY ${fyShort(start)}${d.label ? ` · ${d.label}` : ""}`,
          due: dateOn(start + d.years_after_fy_start, d.month, 0, d.day),
        });
      });
    }
  }

  return out.filter((o) => o.due >= from && o.due <= to).sort((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
}

/** The next `n` legal due dates on or after `from`. */
export function nextOccurrences(rule: ComplianceRule, from: string, n: number): Occurrence[] {
  return occurrencesBetween(rule, from, addDays(from, 800)).slice(0, n);
}

/**
 * The date staff aim for: `daysBefore` days before the legal date, moved to
 * Saturday if it lands on a Sunday, never before today and never after the
 * legal date.
 */
export function targetDate(legalDue: string, daysBefore: number, today: string): string {
  let t = addDays(legalDue, -Math.max(0, daysBefore));
  if (weekday(t) === 0) t = addDays(t, -1);
  if (t < today) t = today;
  return t > legalDue ? legalDue : t;
}

/** In words, for the calendar screen. */
export function describeRule(rule: ComplianceRule): string {
  if (rule.kind === "monthly") {
    const base = rule.months_after === 1 ? `${ordinal(rule.day)} of next month` : `${ordinal(rule.day)}, ${rule.months_after} months after the month`;
    const extra = Object.entries(rule.by_month ?? {}).map(([m, r]) => `${MONTHS[Number(m) - 1]}: ${dateOn(2001, Number(m), r.months_after, r.day).slice(8).replace(/^0/, "")} ${MONTHS[(Number(m) - 1 + r.months_after) % 12]}`);
    return extra.length ? `${base} (${extra.join("; ")})` : base;
  }
  if (rule.kind === "quarterly") {
    const base = rule.months_after === 1 ? `${ordinal(rule.day)} of the month after each quarter` : `${ordinal(rule.day)}, ${rule.months_after} months after each quarter`;
    const extra = Object.entries(rule.by_quarter ?? {}).map(([q, r]) => `${q}: ${ordinal(r!.day)}, ${r!.months_after} months after`);
    return extra.length ? `${base} (${extra.join("; ")})` : base;
  }
  return rule.dates.map((d) => `${d.label ? `${d.label}: ` : ""}${d.day} ${MONTHS[d.month - 1]}`).join(", ");
}

export function frequencyLabel(rule: ComplianceRule): string {
  if (rule.kind === "yearly") return rule.dates.length > 1 ? `${rule.dates.length} times a year` : "Yearly";
  return rule.kind === "monthly" ? "Monthly" : "Quarterly";
}

// ── checking a rule sent by the screen ───────────────────────────────────
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** A clean rule, or an error message. */
export function parseRule(v: unknown): ComplianceRule | { error: string } {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return { error: "Missing the due-date rule" };
  const dayMonths = (o: Record<string, unknown>) => isInt(o.day, 1, 31) && isInt(o.months_after, 0, 24);
  if (r.kind === "monthly" || r.kind === "quarterly") {
    if (!dayMonths(r)) return { error: "Day must be 1-31 and months after 0-24" };
    const extraKey = r.kind === "monthly" ? "by_month" : "by_quarter";
    const extra = (r[extraKey] ?? {}) as Record<string, Record<string, unknown>>;
    if (typeof extra !== "object") return { error: "Bad exceptions" };
    const clean: Record<string, { day: number; months_after: number }> = {};
    for (const [k, o] of Object.entries(extra)) {
      const okKey = r.kind === "monthly" ? isInt(Number(k), 1, 12) && String(Number(k)) === k : (QUARTERS as readonly string[]).includes(k);
      if (!okKey || !o || !dayMonths(o)) return { error: `Bad exception for ${k}` };
      clean[k] = { day: o.day as number, months_after: o.months_after as number };
    }
    const base = { day: r.day as number, months_after: r.months_after as number };
    if (r.kind === "monthly") return { kind: "monthly", ...base, ...(Object.keys(clean).length ? { by_month: clean } : {}) };
    return { kind: "quarterly", ...base, ...(Object.keys(clean).length ? { by_quarter: clean as QuarterlyRule["by_quarter"] } : {}) };
  }
  if (r.kind === "yearly") {
    if (!Array.isArray(r.dates) || r.dates.length < 1 || r.dates.length > 12) return { error: "Give 1 to 12 dates a year" };
    const dates: YearlyDate[] = [];
    for (const d of r.dates as Record<string, unknown>[]) {
      if (!d || !isInt(d.month, 1, 12) || !isInt(d.day, 1, 31) || !isInt(d.years_after_fy_start, 0, 3)) return { error: "Each date needs a month, a day and a year" };
      const label = typeof d.label === "string" ? d.label.trim().slice(0, 40) : "";
      dates.push({ ...(label ? { label } : {}), month: d.month, day: d.day, years_after_fy_start: d.years_after_fy_start });
    }
    return { kind: "yearly", dates };
  }
  return { error: "The rule must be monthly, quarterly or yearly" };
}

/** "20 Dec 2026": always with the year. */
export function formatDue(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : date;
}

/** Task title: "GSTR-3B (monthly) · Nov 2026". */
export function taskTitle(typeName: string, occ: Occurrence): string {
  return `${typeName} · ${occ.label}`.slice(0, 200);
}
