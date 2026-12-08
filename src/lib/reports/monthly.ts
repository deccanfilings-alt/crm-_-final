/**
 * Monthly report maths (docs/work-assignment.md, "Monthly report").
 * Pure: rows in, one line per person out. Months and days are India time.
 *
 * Tasks (action_items, by assignee)
 *   due        target date in the month, not cancelled
 *   done       completed in the month
 *   on_time    of those done, completed on or before the target date
 *   overdue    target date in the month and before today, still open
 * Due date moves (tasks and jobs, counted for the current assignee)
 *   a set date moved to another date or cleared, in the month;
 *   by reason where one was given (src/lib/due-change.ts), else "none"
 * Jobs (by assignee)
 *   closed       closed in the month
 *   avg_days     mean days from created to closed, for those
 *   on_time      of those with a due date, closed on or before it
 * Workspace (owners only): active and portal seconds in the month.
 */
import { DUE_CHANGE_REASONS } from "@/lib/due-change";
import { toISTDateString } from "@/lib/dates";

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface MonthRange {
  month: string;
  /** First and last India dates of the month. */
  first: string;
  last: string;
  /** India midnight at the start, and at the start of the next month. */
  startIso: string;
  endIso: string;
}

export function monthRange(month: string): MonthRange | null {
  const m = MONTH_RE.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  return {
    month,
    first: `${month}-01`,
    last: `${month}-${String(days).padStart(2, "0")}`,
    startIso: new Date(`${month}-01T00:00:00+05:30`).toISOString(),
    endIso: new Date(`${next}-01T00:00:00+05:30`).toISOString(),
  };
}

export interface TaskRow {
  assignee_id: string | null;
  status: string;
  target_date: string | null;
  completed_at: string | null;
}
/** due_changed (from/to = "date [time]") and due_reason (from = reason code) rows. */
export interface TaskEventRow {
  event: string;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  assignee_id: string | null;
}
export interface JobRow {
  assignee_id: string | null;
  created_at: string;
  closed_at: string | null;
  due_date: string | null;
}
export interface JobEventRow {
  details: { from?: string | null; to?: string | null; reason?: string | null } | null;
  created_at: string;
  assignee_id: string | null;
}
export interface WorkspaceRow {
  user_id: string;
  category: string;
  active_seconds: number;
}

export const REASON_KEYS = [...DUE_CHANGE_REASONS.map((r) => r.value), "none"] as const;
export type ReasonKey = (typeof REASON_KEYS)[number];

export interface PersonMonth {
  user_id: string;
  name: string;
  tasks_due: number;
  tasks_done: number;
  tasks_on_time: number;
  tasks_overdue: number;
  date_moves: number;
  reasons: Record<ReasonKey, number>;
  jobs_closed: number;
  jobs_closed_with_due: number;
  jobs_on_time: number;
  /** Mean days from created to closed; null when none closed. */
  avg_days_to_close: number | null;
  /** Owners only; null otherwise. */
  active_seconds: number | null;
  portal_seconds: number | null;
}

const zeroReasons = (): Record<ReasonKey, number> =>
  Object.fromEntries(REASON_KEYS.map((k) => [k, 0])) as Record<ReasonKey, number>;

const dateOf = (v: string | null | undefined): string | null => (v ? v.trim().split(/\s+/)[0] || null : null);

export function buildMonthlyReport(args: {
  range: MonthRange;
  today: string;
  people: Array<{ user_id: string; name: string }>;
  tasks: TaskRow[];
  taskEvents: TaskEventRow[];
  jobs: JobRow[];
  jobEvents: JobEventRow[];
  /** Pass only for owners. */
  workspace?: WorkspaceRow[];
}): PersonMonth[] {
  const { range, today } = args;
  const inMonth = (day: string | null) => !!day && day >= range.first && day <= range.last;
  const withWorkspace = args.workspace !== undefined;

  const rows = new Map<string, PersonMonth>();
  const closeDays = new Map<string, number[]>();
  for (const p of args.people) {
    rows.set(p.user_id, {
      user_id: p.user_id,
      name: p.name,
      tasks_due: 0,
      tasks_done: 0,
      tasks_on_time: 0,
      tasks_overdue: 0,
      date_moves: 0,
      reasons: zeroReasons(),
      jobs_closed: 0,
      jobs_closed_with_due: 0,
      jobs_on_time: 0,
      avg_days_to_close: null,
      active_seconds: withWorkspace ? 0 : null,
      portal_seconds: withWorkspace ? 0 : null,
    });
  }
  const row = (id: string | null) => (id ? rows.get(id) : undefined);

  for (const t of args.tasks) {
    const r = row(t.assignee_id);
    if (!r) continue;
    if (t.status !== "cancelled" && inMonth(t.target_date)) {
      r.tasks_due++;
      if (t.status !== "completed" && t.target_date! < today) r.tasks_overdue++;
    }
    if (t.status === "completed" && t.completed_at) {
      const doneDay = toISTDateString(t.completed_at);
      if (inMonth(doneDay)) {
        r.tasks_done++;
        if (t.target_date && doneDay <= t.target_date) r.tasks_on_time++;
      }
    }
  }

  // A move is a set date that changed to another date (time-only changes don't count).
  const named = new Map<string, number>(); // reasons given, per person
  for (const e of args.taskEvents) {
    const r = row(e.assignee_id);
    if (!r || !inMonth(toISTDateString(e.created_at))) continue;
    if (e.event === "due_changed") {
      const from = dateOf(e.from_value);
      if (from && from !== dateOf(e.to_value)) r.date_moves++;
    } else if (e.event === "due_reason") {
      const key = (REASON_KEYS as readonly string[]).includes(e.from_value ?? "") ? (e.from_value as ReasonKey) : "other";
      r.reasons[key]++;
      named.set(r.user_id, (named.get(r.user_id) ?? 0) + 1);
    }
  }
  for (const e of args.jobEvents) {
    const r = row(e.assignee_id);
    if (!r || !inMonth(toISTDateString(e.created_at))) continue;
    const from = e.details?.from ?? null;
    if (!from || from === (e.details?.to ?? null)) continue;
    r.date_moves++;
    const reason = e.details?.reason;
    if (reason) {
      const key = (REASON_KEYS as readonly string[]).includes(reason) ? (reason as ReasonKey) : "other";
      r.reasons[key]++;
      named.set(r.user_id, (named.get(r.user_id) ?? 0) + 1);
    }
  }
  for (const r of rows.values()) r.reasons.none = Math.max(0, r.date_moves - (named.get(r.user_id) ?? 0));

  for (const j of args.jobs) {
    const r = row(j.assignee_id);
    if (!r || !j.closed_at) continue;
    const closedDay = toISTDateString(j.closed_at);
    if (!inMonth(closedDay)) continue;
    r.jobs_closed++;
    if (j.due_date) {
      r.jobs_closed_with_due++;
      if (closedDay <= j.due_date) r.jobs_on_time++;
    }
    const days = (Date.parse(j.closed_at) - Date.parse(j.created_at)) / 864e5;
    if (Number.isFinite(days)) closeDays.set(r.user_id, [...(closeDays.get(r.user_id) ?? []), Math.max(0, days)]);
  }
  for (const [id, list] of closeDays) {
    const r = rows.get(id)!;
    r.avg_days_to_close = Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10;
  }

  for (const w of args.workspace ?? []) {
    const r = rows.get(w.user_id);
    if (!r || w.category === "break") continue;
    r.active_seconds! += w.active_seconds;
    if (w.category === "portal") r.portal_seconds! += w.active_seconds;
  }

  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Whole percent, or null when there's nothing to divide by. */
export function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

const hours = (s: number | null) => (s === null ? "" : (s / 3600).toFixed(1));

function csvCell(v: string | number | null): string {
  const s = v === null ? "" : String(v);
  // Formula-looking text is quoted with a leading apostrophe (CSV injection).
  const safe = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function monthlyCsv(month: string, rows: PersonMonth[]): string {
  const withWorkspace = rows.some((r) => r.active_seconds !== null);
  const reasonHeads = DUE_CHANGE_REASONS.map((r) => `Moves: ${r.label}`);
  const head = [
    "Month",
    "Person",
    "Tasks due",
    "Tasks done",
    "Done on time",
    "On time %",
    "Still overdue",
    "Due date moves",
    ...reasonHeads,
    "Moves: no reason",
    "Jobs closed",
    "Jobs on time",
    "Jobs with due date",
    "Avg days to close",
    ...(withWorkspace ? ["Active hours", "Portal hours"] : []),
  ];
  const lines = rows.map((r) =>
    [
      month,
      r.name,
      r.tasks_due,
      r.tasks_done,
      r.tasks_on_time,
      pct(r.tasks_on_time, r.tasks_done),
      r.tasks_overdue,
      r.date_moves,
      ...DUE_CHANGE_REASONS.map((x) => r.reasons[x.value]),
      r.reasons.none,
      r.jobs_closed,
      r.jobs_on_time,
      r.jobs_closed_with_due,
      r.avg_days_to_close,
      ...(withWorkspace ? [hours(r.active_seconds), hours(r.portal_seconds)] : []),
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.map(csvCell).join(","), ...lines].join("\r\n") + "\r\n";
}
