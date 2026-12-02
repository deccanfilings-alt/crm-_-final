/**
 * Minimal 5-field cron matcher: "minute hour day-of-month month day-of-week".
 *
 * Supports the forms vercel.json uses: `*`, numbers, ranges `a-b`,
 * steps `*\/n` and `a-b/n`, and comma lists. Day-of-week is 0-6
 * (Sunday = 0; 7 is also Sunday). Times are UTC, the same as Vercel
 * Cron, so one schedule means the same thing on both hosts.
 *
 * As in standard cron, when both day-of-month and day-of-week are
 * restricted, a day matches if EITHER matches.
 */

export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const;

function parseField(expr: string, min: number, max: number, name: string): Set<number> {
  const out = new Set<number>();
  for (const part of expr.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`Invalid cron ${name} "${part}"`);
    const [, range, stepStr] = m;
    const step = stepStr ? Number(stepStr) : 1;
    if (step < 1) throw new Error(`Invalid cron step in ${name} "${part}"`);
    let lo: number;
    let hi: number;
    if (range === "*") {
      lo = min;
      hi = max;
    } else if (range.includes("-")) {
      [lo, hi] = range.split("-").map(Number);
    } else {
      lo = Number(range);
      hi = stepStr ? max : lo;
    }
    if (lo < min || hi > max || lo > hi) {
      throw new Error(`Cron ${name} "${part}" is out of range ${min}-${max}`);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`Cron expression needs 5 fields, got ${parts.length}: "${expression}"`);
  }
  const sets = parts.map((p, i) => parseField(p, FIELDS[i].min, FIELDS[i].max, FIELDS[i].name));
  const daysOfWeek = new Set([...sets[4]].map((d) => (d === 7 ? 0 : d)));
  return {
    minutes: sets[0],
    hours: sets[1],
    daysOfMonth: sets[2],
    months: sets[3],
    daysOfWeek,
    domRestricted: parts[2] !== "*",
    dowRestricted: parts[4] !== "*",
  };
}

/** True when `date` (its UTC minute) is a time the schedule fires. */
export function cronMatches(schedule: CronSchedule, date: Date): boolean {
  if (!schedule.minutes.has(date.getUTCMinutes())) return false;
  if (!schedule.hours.has(date.getUTCHours())) return false;
  if (!schedule.months.has(date.getUTCMonth() + 1)) return false;
  const domOk = schedule.daysOfMonth.has(date.getUTCDate());
  const dowOk = schedule.daysOfWeek.has(date.getUTCDay());
  if (schedule.domRestricted && schedule.dowRestricted) return domOk || dowOk;
  return domOk && dowOk;
}
