/**
 * Tasks -> My tasks -> "Today": one screen instead of searching by date.
 * Pure: open tasks in, four groups out. Days are India days (YYYY-MM-DD).
 *
 *   carried   still open, due before today: oldest first. The due date is
 *             NOT changed, so late counts in reports stay honest.
 *   today     due today: by priority, then time
 *   week      due in the next 7 days (tomorrow to today + 7): soonest first
 *   later     due after that: soonest first
 */

export interface MyDayTask {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  target_date: string;
  due_at?: string | null;
  created_at?: string;
  contact?: { name: string | null } | null;
  job?: { service_name: string | null } | null;
}

export interface MyDayGroups<T> {
  carried: T[];
  today: T[];
  week: T[];
  later: T[];
}

/** How far ahead the "Next 7 days" group reaches. */
export const WEEK_AHEAD_DAYS = 7;

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const CLOSED = new Set(["completed", "cancelled"]);

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative if `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** "1 day late", "6 days late"; "" when not late. */
export function lateLabel(targetDate: string, today: string): string {
  const n = daysBetween(targetDate, today);
  if (n <= 0) return "";
  return n === 1 ? "1 day late" : `${n} days late`;
}

/** Case-insensitive match on task, notes, client and service. Empty query matches all. */
export function matchesSearch(task: MyDayTask, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [task.title, task.description, task.contact?.name, task.job?.service_name].some(
    (v) => typeof v === "string" && v.toLowerCase().includes(q),
  );
}

function byPriorityThenTime(a: MyDayTask, b: MyDayTask): number {
  const p = (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
  if (p) return p;
  if (a.due_at && b.due_at) return a.due_at.localeCompare(b.due_at);
  if (a.due_at) return -1;
  if (b.due_at) return 1;
  return (a.created_at ?? "").localeCompare(b.created_at ?? "");
}

function byDateThenPriority(a: MyDayTask, b: MyDayTask): number {
  return a.target_date.localeCompare(b.target_date) || byPriorityThenTime(a, b);
}

export function groupMyDay<T extends MyDayTask>(tasks: T[], today: string, query = ""): MyDayGroups<T> {
  const groups: MyDayGroups<T> = { carried: [], today: [], week: [], later: [] };
  for (const t of tasks) {
    if (CLOSED.has(t.status) || !t.target_date || !matchesSearch(t, query)) continue;
    // Waiting for review isn't overdue (same rule as the red count in the menu
    // and the Team banner); a past-date one shows under Today with its status.
    if (t.target_date < today && t.status !== "review") groups.carried.push(t);
    else if (t.target_date <= today) groups.today.push(t);
    else if (daysBetween(today, t.target_date) <= WEEK_AHEAD_DAYS) groups.week.push(t);
    else groups.later.push(t);
  }
  groups.carried.sort(byDateThenPriority);
  groups.today.sort(byPriorityThenTime);
  groups.week.sort(byDateThenPriority);
  groups.later.sort(byDateThenPriority);
  return groups;
}

/**
 * New due_at when a task moves to `newDate`: keeps the same India time of day,
 * or null if it had no time.
 */
export function movedDueAt(dueAt: string | null | undefined, newDate: string): string | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  if (Number.isNaN(d.getTime())) return null;
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return new Date(`${newDate}T${hm}:00+05:30`).toISOString();
}

function plusDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Quick "move to" choices: tomorrow (Monday if that's a Sunday), next Monday, a week on. */
export function moveChoices(today: string): { label: string; date: string }[] {
  let tomorrow = plusDays(today, 1);
  if (new Date(`${tomorrow}T00:00:00Z`).getUTCDay() === 0) tomorrow = plusDays(tomorrow, 1);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const nextMonday = plusDays(today, ((8 - dow) % 7) || 7);
  const out = [
    { label: "Tomorrow", date: tomorrow },
    { label: "Next Monday", date: nextMonday },
    { label: "In a week", date: plusDays(today, 7) },
  ];
  return out.filter((c, i) => out.findIndex((o) => o.date === c.date) === i);
}
