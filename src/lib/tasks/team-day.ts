// Tasks -> Team -> "Team today" (docs/work-assignment.md, "Team today").
// One screen for Team Leaders and the owner: everything due on a day, every
// task still open from earlier days, and what was finished that day, per
// person, with the things that need a leader on top. Pure functions; the
// data comes from GET /api/action-items/team-day.

import { daysBetween, lateLabel, matchesSearch, type MyDayTask } from "./my-day";

export interface TeamDayTask extends MyDayTask {
  assignee_id: string | null;
  completed_at?: string | null;
}

export interface TeamDayMember {
  user_id: string;
  full_name: string | null;
  avatar_url?: string | null;
}

export type TaskKind = "overdue" | "due" | "done";

export interface PersonDay<T> {
  member: TeamDayMember;
  overdue: T[];
  due: T[];
  done: T[];
  /** Done ÷ (done + still open due that day); null when nothing was due or done. */
  progress: number | null;
}

export interface TeamDay<T> {
  totals: { overdue: number; due: number; done: number; review: number };
  /** Overdue, waiting for review, or urgent/high and not started (due that day). Most late first. */
  attention: T[];
  people: PersonDay<T>[];
  /** No open task due that day, nothing overdue, nothing done. */
  nothingPlanned: TeamDayMember[];
  /** Had work due that day but finished none of it (only for today). */
  noneDone: TeamDayMember[];
}

export interface TeamDayFilters {
  query?: string;
  person?: string; // user_id, "" = everyone
  status?: string; // todo | in_progress | review | completed, "" = any
  priority?: string; // urgent | high | normal | low, "" = any
}

const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Which part of the day a task belongs to, or null if it doesn't belong to this day. */
export function kindOf(t: TeamDayTask, day: string, doneOnDay: (t: TeamDayTask) => boolean): TaskKind | null {
  if (t.status === "cancelled") return null;
  if (t.status === "completed") return doneOnDay(t) ? "done" : null;
  // Waiting for review isn't overdue (one rule everywhere: src/lib/tasks/team-health.ts);
  // it still shows on the day, flagged by its Review status.
  if (t.target_date < day) return t.status === "review" ? "due" : "overdue";
  if (t.target_date === day) return "due";
  return null;
}

/** Was it completed on this India day? */
export function completedOn(day: string) {
  const start = Date.parse(`${day}T00:00:00+05:30`);
  const end = start + 86_400_000;
  return (t: TeamDayTask) => {
    const at = t.completed_at ? Date.parse(t.completed_at) : NaN;
    // No completion time recorded: count it on the day it was due.
    if (Number.isNaN(at)) return t.target_date === day;
    return at >= start && at < end;
  };
}

function needsAttention(t: TeamDayTask, kind: TaskKind): boolean {
  if (kind === "done") return false;
  if (kind === "overdue") return true;
  if (t.status === "review") return true;
  return t.status === "todo" && (t.priority === "urgent" || t.priority === "high");
}

function byUrgency(day: string) {
  return (a: TeamDayTask, b: TeamDayTask) =>
    daysBetween(b.target_date, day) - daysBetween(a.target_date, day) ||
    (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2) ||
    a.title.localeCompare(b.title);
}

export function passes(t: TeamDayTask, f: TeamDayFilters): boolean {
  if (f.person && t.assignee_id !== f.person) return false;
  if (f.status && t.status !== f.status) return false;
  if (f.priority && t.priority !== f.priority) return false;
  return matchesSearch(t, f.query ?? "");
}

/** Build the day. `today` decides whether "no task done yet" is shown. */
export function buildTeamDay<T extends TeamDayTask>(
  tasks: T[],
  members: TeamDayMember[],
  day: string,
  today: string,
  filters: TeamDayFilters = {},
): TeamDay<T> {
  const doneOnDay = completedOn(day);
  const sort = byUrgency(day);
  const byPerson = new Map<string, PersonDay<T>>();
  for (const m of members) byPerson.set(m.user_id, { member: m, overdue: [], due: [], done: [], progress: null });

  const attention: T[] = [];
  const totals = { overdue: 0, due: 0, done: 0, review: 0 };
  for (const t of tasks) {
    const kind = kindOf(t, day, doneOnDay);
    if (!kind || !t.assignee_id || !passes(t, filters)) continue;
    let p = byPerson.get(t.assignee_id);
    if (!p) {
      // Assigned to someone no longer listed (left the team): still shown.
      p = { member: { user_id: t.assignee_id, full_name: null }, overdue: [], due: [], done: [], progress: null };
      byPerson.set(t.assignee_id, p);
    }
    p[kind].push(t);
    totals[kind]++;
    if (t.status === "review") totals.review++;
    if (needsAttention(t, kind)) attention.push(t);
  }

  const people = [...byPerson.values()]
    .filter((p) => !filters.person || p.member.user_id === filters.person)
    .map((p) => {
      p.overdue.sort(sort);
      p.due.sort(sort);
      const open = p.due.length;
      const done = p.done.length;
      return { ...p, progress: open + done === 0 ? null : done / (open + done) };
    });
  const empty = (p: PersonDay<T>) => p.overdue.length + p.due.length + p.done.length === 0;
  const filtering = !!(filters.query || filters.status || filters.priority);

  return {
    totals,
    attention: attention.sort(sort),
    // Busiest-late first, then by name; people with nothing listed last.
    people: people
      .filter((p) => !filtering || !empty(p))
      .sort(
        (a, b) =>
          Number(empty(a)) - Number(empty(b)) ||
          b.overdue.length - a.overdue.length ||
          (a.member.full_name ?? "").localeCompare(b.member.full_name ?? ""),
      ),
    nothingPlanned: filtering ? [] : people.filter((p) => p.overdue.length === 0 && p.due.length === 0 && p.done.length === 0).map((p) => p.member),
    noneDone: day === today && !filtering ? people.filter((p) => p.due.length > 0 && p.done.length === 0).map((p) => p.member) : [],
  };
}

/** "2 days late", "due today", "done" for a row. */
export function rowLabel(t: TeamDayTask, day: string, kind: TaskKind): string {
  if (kind === "done") return "done";
  if (kind === "overdue") return lateLabel(t.target_date, day);
  return "due this day";
}
