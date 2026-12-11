// Monthly report → Tasks and By client (docs/work-assignment.md, "Monthly
// report: task detail"). Pure: task rows in, outcomes, client totals and
// CSV out. Days are India days (YYYY-MM-DD).
//
// A month's tasks: due in the month, done in the month, or due before it
// and still open (carried into the month).
import { toISTDateString } from "@/lib/dates";
import { toCsv } from "@/lib/wam/report";
import { formatMinutes } from "@/lib/tasks/time-spent";

export interface DetailTask {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  target_date: string | null;
  completed_at: string | null;
  assignee_id: string | null;
  person: string;
  client: string | null;
  service: string | null;
  time_spent_minutes: number | null;
  audited: boolean;
  /** Due date moves recorded in the month. */
  moves: number;
}

export type Outcome = "on_time" | "late" | "carried" | "open" | "cancelled";

export const OUTCOME_LABEL: Record<Outcome, string> = {
  on_time: "Done on time",
  late: "Done late",
  carried: "Carried forward",
  open: "Open, not due yet",
  cancelled: "Cancelled",
};

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Outcome as of today, and days late (done late, or still open past due). */
export function taskOutcome(t: Pick<DetailTask, "status" | "target_date" | "completed_at">, today: string): {
  outcome: Outcome;
  daysLate: number;
} {
  if (t.status === "cancelled") return { outcome: "cancelled", daysLate: 0 };
  if (t.status === "completed") {
    const doneDay = t.completed_at ? toISTDateString(t.completed_at) : null;
    if (doneDay && t.target_date && doneDay > t.target_date) {
      return { outcome: "late", daysLate: daysBetween(t.target_date, doneDay) };
    }
    return { outcome: "on_time", daysLate: 0 };
  }
  if (t.target_date && t.target_date < today) return { outcome: "carried", daysLate: daysBetween(t.target_date, today) };
  return { outcome: "open", daysLate: 0 };
}

export interface DetailRow extends DetailTask {
  outcome: Outcome;
  days_late: number;
  done_on: string | null;
}

/** Rows sorted by client, then due date. */
export function buildDetailRows(tasks: DetailTask[], today: string): DetailRow[] {
  return tasks
    .map((t) => {
      const o = taskOutcome(t, today);
      return { ...t, outcome: o.outcome, days_late: o.daysLate, done_on: t.completed_at ? toISTDateString(t.completed_at) : null };
    })
    .sort(
      (a, b) =>
        (a.client ? 0 : 1) - (b.client ? 0 : 1) ||
        (a.client ?? "").localeCompare(b.client ?? "") ||
        (a.target_date ?? "").localeCompare(b.target_date ?? "") ||
        a.title.localeCompare(b.title),
    );
}

export interface ClientMonth {
  client: string;
  tasks: number;
  done: number;
  late: number;
  carried: number;
  open: number;
  cancelled: number;
  minutes: number;
  /** Done tasks with no time entered. */
  no_time: number;
  people: string[];
  services: string[];
}

export const NO_CLIENT = "No client";

/** One line per client (most tasks first, "No client" last). */
export function summarizeClients(rows: DetailRow[]): ClientMonth[] {
  const by = new Map<string, ClientMonth>();
  for (const r of rows) {
    const key = r.client?.trim() || NO_CLIENT;
    let c = by.get(key);
    if (!c) {
      c = { client: key, tasks: 0, done: 0, late: 0, carried: 0, open: 0, cancelled: 0, minutes: 0, no_time: 0, people: [], services: [] };
      by.set(key, c);
    }
    c.tasks++;
    if (r.outcome === "on_time" || r.outcome === "late") {
      c.done++;
      if (r.outcome === "late") c.late++;
      if (typeof r.time_spent_minutes === "number") c.minutes += r.time_spent_minutes;
      else c.no_time++;
    } else if (r.outcome === "carried") c.carried++;
    else if (r.outcome === "open") c.open++;
    else c.cancelled++;
    if (!c.people.includes(r.person)) c.people.push(r.person);
    if (r.service && !c.services.includes(r.service)) c.services.push(r.service);
  }
  return [...by.values()].sort(
    (a, b) =>
      Number(a.client === NO_CLIENT) - Number(b.client === NO_CLIENT) || b.tasks - a.tasks || a.client.localeCompare(b.client),
  );
}

export function detailCsv(rows: DetailRow[]): string {
  return toCsv(
    ["Client", "Task", "Service", "Person", "Priority", "Due", "Result", "Done on", "Days late", "Time spent", "Minutes", "Date moves", "Audited"],
    rows.map((r) => [
      r.client ?? "",
      r.title,
      r.service ?? "",
      r.person,
      r.priority ?? "",
      r.target_date ?? "",
      OUTCOME_LABEL[r.outcome],
      r.done_on ?? "",
      r.days_late || "",
      typeof r.time_spent_minutes === "number" ? formatMinutes(r.time_spent_minutes) : "",
      r.time_spent_minutes ?? "",
      r.moves || "",
      r.audited ? "Yes" : "",
    ]),
  );
}

export function clientsCsv(rows: ClientMonth[]): string {
  return toCsv(
    ["Client", "Tasks", "Done", "Done late", "Carried forward", "Open", "Cancelled", "Time spent", "Minutes", "Done without time", "People", "Services"],
    rows.map((c) => [
      c.client,
      c.tasks,
      c.done,
      c.late,
      c.carried,
      c.open,
      c.cancelled,
      c.minutes ? formatMinutes(c.minutes) : "",
      c.minutes,
      c.no_time,
      c.people.join(", "),
      c.services.join(", "),
    ]),
  );
}
