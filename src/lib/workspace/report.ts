import { toISTDateString } from "@/lib/dates";

/**
 * Workspace report maths (docs/workspace.md §7.3). Pure: rows in, totals
 * out. Days are India dates of the segment start.
 */

export interface ReportRow {
  user_id: string;
  job_id: string | null;
  domain: string;
  category: string;
  started_at: string;
  active_seconds: number;
  idle_seconds: number;
  /** Count only; absent before migration 090. */
  clicks?: number | null;
}

export interface Buckets {
  portal: number;
  work: number;
  non_work: number;
  other: number;
  external: number;
  idle: number;
  break: number;
  /** Mouse clicks in portal tabs (count only). */
  clicks: number;
}

const empty = (): Buckets => ({ portal: 0, work: 0, non_work: 0, other: 0, external: 0, idle: 0, break: 0, clicks: 0 });

/** Active seconds in a bucket (break time is kept apart, never "active"). */
export function addRow(b: Buckets, r: ReportRow): void {
  if (r.category === "break") {
    b.break += r.active_seconds + r.idle_seconds;
    return;
  }
  const key = (["portal", "work", "non_work", "other", "external"] as const).find((k) => k === r.category) ?? "other";
  b[key] += r.active_seconds;
  b.idle += r.idle_seconds;
  b.clicks += Number(r.clicks) || 0;
}

export interface PersonDay extends Buckets {
  user_id: string;
  day: string;
  active: number;
}

export interface JobTotal {
  job_id: string;
  active: number;
  portal: number;
  /** Active seconds per portal domain, largest first. */
  domains: Array<{ domain: string; seconds: number }>;
}

export function activeOf(b: Buckets): number {
  return b.portal + b.work + b.non_work + b.other + b.external;
}

export function personDays(rows: ReportRow[]): PersonDay[] {
  const map = new Map<string, PersonDay>();
  for (const r of rows) {
    const day = toISTDateString(r.started_at);
    const key = `${r.user_id}|${day}`;
    let pd = map.get(key);
    if (!pd) {
      pd = { user_id: r.user_id, day, active: 0, ...empty() };
      map.set(key, pd);
    }
    addRow(pd, r);
  }
  const out = [...map.values()];
  for (const pd of out) pd.active = activeOf(pd);
  return out.sort((a, b) => (a.day === b.day ? a.user_id.localeCompare(b.user_id) : b.day.localeCompare(a.day)));
}

export function jobTotals(rows: ReportRow[]): JobTotal[] {
  const map = new Map<string, { b: Buckets; domains: Map<string, number> }>();
  for (const r of rows) {
    if (!r.job_id || r.category === "break") continue;
    let t = map.get(r.job_id);
    if (!t) {
      t = { b: empty(), domains: new Map() };
      map.set(r.job_id, t);
    }
    addRow(t.b, r);
    if (r.category === "portal") t.domains.set(r.domain, (t.domains.get(r.domain) ?? 0) + r.active_seconds);
  }
  return [...map.entries()]
    .map(([job_id, t]) => ({
      job_id,
      active: activeOf(t.b),
      portal: t.b.portal,
      domains: [...t.domains.entries()].map(([domain, seconds]) => ({ domain, seconds })).sort((a, b) => b.seconds - a.seconds),
    }))
    .sort((a, b) => b.active - a.active);
}

const minutes = (s: number) => (s / 60).toFixed(1);

function csvCell(v: string): string {
  // Leading = + - @ would run as a formula in Excel.
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function personDaysCsv(days: PersonDay[], names: Record<string, string>): string {
  const head = ["date", "person", "active_min", "portal_min", "work_min", "non_work_min", "other_min", "external_min", "idle_min", "break_min", "clicks"];
  const lines = days.map((d) =>
    [
      d.day,
      names[d.user_id] ?? d.user_id,
      minutes(d.active),
      minutes(d.portal),
      minutes(d.work),
      minutes(d.non_work),
      minutes(d.other),
      minutes(d.external),
      minutes(d.idle),
      minutes(d.break),
      String(d.clicks),
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n") + "\n";
}
