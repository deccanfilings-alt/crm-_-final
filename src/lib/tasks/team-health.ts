// Team numbers with the rules agreed on 14 Dec 2026 (docs/work-assignment.md,
// "Correct numbers, part B"). Pure, so the rules are tested in one place.
//
//   On time   done on or before its date, counting tasks finished in the
//             period. Tasks created with a date that had already passed
//             ("born late") are left out: they could never be on time.
//   Overdue   open, its date has passed, and not waiting for review (the
//             doer has finished; the wait is on the reviewer).
//   Old       overdue by more than 14 days.
//   Left      open tasks of someone no longer in the team.
//   Too few   under 5 finished tasks: no percentage, "too few to tell".

export const OLD_AFTER_DAYS = 14;
export const MIN_FOR_RATE = 5;

export interface HealthTask {
  id: string;
  title?: string | null;
  assignee_id: string | null;
  status: string;
  target_date: string;
  created_at: string;
  completed_at: string | null;
}

const CLOSED = new Set(["completed", "cancelled"]);

/** YYYY-MM-DD of an ISO timestamp in India time. */
export function istDay(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
}

function days(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Created after its own date had passed: it could never be done on time. */
export function bornLate(t: Pick<HealthTask, "created_at" | "target_date">): boolean {
  return istDay(t.created_at) > t.target_date;
}

export function isOpen(t: Pick<HealthTask, "status">): boolean {
  return !CLOSED.has(t.status);
}

/** Open, date passed, and not waiting for review. */
export function isOverdue(t: Pick<HealthTask, "status" | "target_date">, today: string): boolean {
  return isOpen(t) && t.status !== "review" && t.target_date < today;
}

export interface PersonHealth {
  open_count: number;
  overdue_count: number;
  review_count: number;
  due_today_count: number;
  /** Finished in the period, born-late ones left out. */
  completed_count: number;
  completed_on_time: number;
  /** Finished in the period but left out of on time (born late). */
  left_out_count: number;
  avg_days_late: number | null;
  oldest_overdue_date: string | null;
}

export function personHealth(tasks: HealthTask[], today: string, from: string, to: string): PersonHealth {
  const p: PersonHealth = {
    open_count: 0,
    overdue_count: 0,
    review_count: 0,
    due_today_count: 0,
    completed_count: 0,
    completed_on_time: 0,
    left_out_count: 0,
    avg_days_late: null,
    oldest_overdue_date: null,
  };
  let lateSum = 0;
  for (const t of tasks) {
    if (isOpen(t)) {
      p.open_count++;
      if (t.status === "review") p.review_count++;
      if (t.target_date === today) p.due_today_count++;
      if (isOverdue(t, today)) {
        p.overdue_count++;
        if (!p.oldest_overdue_date || t.target_date < p.oldest_overdue_date) p.oldest_overdue_date = t.target_date;
      }
      continue;
    }
    if (t.status !== "completed" || !t.completed_at) continue;
    const done = istDay(t.completed_at);
    if (done < from || done > to) continue;
    if (bornLate(t)) {
      p.left_out_count++;
      continue;
    }
    p.completed_count++;
    const late = Math.max(0, days(t.target_date, done));
    lateSum += late;
    if (late === 0) p.completed_on_time++;
  }
  if (p.completed_count > 0) p.avg_days_late = Math.round((lateSum / p.completed_count) * 10) / 10;
  return p;
}

/** "3 of 4 on time" style figure; no percentage under MIN_FOR_RATE. */
export function onTimeFigure(onTime: number, done: number): { pct: number | null; text: string } {
  if (done === 0) return { pct: null, text: "nothing finished yet" };
  if (done < MIN_FOR_RATE) return { pct: null, text: `${onTime} of ${done} on time (too few to tell)` };
  const pct = Math.round((onTime / done) * 100);
  return { pct, text: `${onTime} of ${done} on time` };
}

export interface TeamSummary {
  /** Every open task in the account (whoever has it, or nobody). */
  open: number;
  overdue: number;
  /** Of overdue, more than OLD_AFTER_DAYS late. */
  overdue_old: number;
  /** Open tasks waiting for review. */
  review: number;
  /** Open tasks of someone no longer in the team. */
  left: number;
  /** Open tasks with nobody on them. */
  unassigned: number;
}

export type SummaryList = Exclude<keyof TeamSummary, "open">;

/** Which banner lists a task belongs to (a task can be in several). */
export function summaryLists(t: HealthTask, members: Set<string>, today: string): SummaryList[] {
  if (!isOpen(t)) return [];
  const out: SummaryList[] = [];
  if (isOverdue(t, today)) {
    out.push("overdue");
    if (days(t.target_date, today) > OLD_AFTER_DAYS) out.push("overdue_old");
  }
  if (t.status === "review") out.push("review");
  if (!t.assignee_id) out.push("unassigned");
  else if (!members.has(t.assignee_id)) out.push("left");
  return out;
}

export function teamSummary(tasks: HealthTask[], members: Set<string>, today: string): TeamSummary {
  const s: TeamSummary = { open: 0, overdue: 0, overdue_old: 0, review: 0, left: 0, unassigned: 0 };
  for (const t of tasks) {
    if (isOpen(t)) s.open++;
    for (const k of summaryLists(t, members, today)) s[k]++;
  }
  return s;
}

/** YYYY-MM-DD n days before a date. */
export function daysBefore(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}
