/**
 * Tasks -> Team -> Audit: Team Leaders check the team's tasks in one place.
 * Pure: tasks in, one summary line per person and filtered rows out.
 * Days are India days (YYYY-MM-DD).
 *
 * Per person
 *   open        still open (any date)
 *   carried     open and due before today
 *   done        finished in the chosen range
 *   doneLate    of those, finished after the due date
 *   unaudited   open or done-in-range tasks with no "Audited" tick
 */
import { toISTDateString } from "@/lib/dates";

export interface AuditTask {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  target_date: string;
  completed_at?: string | null;
  assignee_id: string | null;
  audited_at?: string | null;
  contact?: { name: string | null } | null;
  job?: { service_name: string | null } | null;
  assignee?: { full_name: string | null } | null;
  time_spent_minutes?: number | null;
}

export interface PersonSummary {
  userId: string;
  name: string;
  open: number;
  carried: number;
  done: number;
  doneLate: number;
  unaudited: number;
  /** Minutes entered on tasks done in the range (migration 100). */
  minutes: number;
  /** Tasks done in the range with no time entered. */
  noTime: number;
  /** Many tasks carried or finished late: worth a look. */
  needsAttention: boolean;
}

export function finishedLate(t: Pick<AuditTask, "completed_at" | "target_date">): boolean {
  if (!t.completed_at || !t.target_date) return false;
  return toISTDateString(t.completed_at) > t.target_date;
}

export function summarizeTeam(open: AuditTask[], done: AuditTask[], today: string): PersonSummary[] {
  const by = new Map<string, PersonSummary>();
  const get = (t: AuditTask) => {
    const id = t.assignee_id ?? "none";
    let p = by.get(id);
    if (!p) {
      p = { userId: id, name: t.assignee?.full_name || "Unassigned", open: 0, carried: 0, done: 0, doneLate: 0, unaudited: 0, minutes: 0, noTime: 0, needsAttention: false };
      by.set(id, p);
    }
    return p;
  };
  for (const t of open) {
    const p = get(t);
    p.open++;
    if (t.target_date < today) p.carried++;
    if (!t.audited_at) p.unaudited++;
  }
  for (const t of done) {
    const p = get(t);
    p.done++;
    if (finishedLate(t)) p.doneLate++;
    if (!t.audited_at) p.unaudited++;
    if (typeof t.time_spent_minutes === "number") p.minutes += t.time_spent_minutes;
    else p.noTime++;
  }
  const list = [...by.values()];
  for (const p of list) p.needsAttention = p.carried >= 3 || p.doneLate >= 3;
  return list.sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention) || b.carried - a.carried || a.name.localeCompare(b.name));
}

export type RangePreset = "this_week" | "last_week" | "this_month" | "last_month";

function shift(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Date range for a preset; weeks start on Monday. `today` is the India day. */
export function auditRange(preset: RangePreset, today: string): { from: string; to: string } {
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = shift(today, -dow);
  if (preset === "this_week") return { from: monday, to: today };
  if (preset === "last_week") return { from: shift(monday, -7), to: shift(monday, -1) };
  const first = `${today.slice(0, 7)}-01`;
  if (preset === "this_month") return { from: first, to: today };
  const lastPrev = shift(first, -1);
  return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
}

export type AuditFilter = {
  person?: string; // user id, "" = everyone
  audited?: "all" | "yes" | "no";
  priority?: string; // "" = any
  query?: string;
};

export function filterAuditRows<T extends AuditTask>(rows: T[], f: AuditFilter): T[] {
  const q = f.query?.trim().toLowerCase() ?? "";
  return rows.filter((t) => {
    if (f.person && (t.assignee_id ?? "none") !== f.person) return false;
    if (f.audited === "yes" && !t.audited_at) return false;
    if (f.audited === "no" && t.audited_at) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (q) {
      const hay = [t.title, t.description, t.contact?.name, t.job?.service_name, t.assignee?.full_name];
      if (!hay.some((v) => typeof v === "string" && v.toLowerCase().includes(q))) return false;
    }
    return true;
  });
}

/** Rows grouped by client name ("No client" last), keeping row order inside a group. */
export function groupByClient<T extends AuditTask>(rows: T[]): Array<{ client: string; rows: T[] }> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = r.contact?.name?.trim() || "";
    const list = m.get(k) ?? [];
    list.push(r);
    m.set(k, list);
  }
  return [...m.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([client, list]) => ({ client: client || "No client", rows: list }));
}
