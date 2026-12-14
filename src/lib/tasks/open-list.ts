// Tasks -> All open: grouping, sorting, search and CSV for the list
// (src/components/tasks/open-tasks-view.tsx). Pure, so it's tested.

export interface OpenListTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  target_date: string;
  created_at: string;
  legal_due_date?: string | null;
  assignee_id?: string;
  assignee?: { full_name: string | null } | null;
  contact?: { id: string; name: string | null } | null;
}

export type GroupBy = "none" | "due" | "person" | "client" | "status";
export type SortBy = "due" | "priority" | "client" | "newest";

export const GROUP_LABELS: Record<GroupBy, string> = {
  none: "No groups",
  due: "Due date",
  person: "Person",
  client: "Client",
  status: "Status",
};
export const SORT_LABELS: Record<SortBy, string> = {
  due: "Oldest due first",
  priority: "Most urgent first",
  client: "Client A–Z",
  newest: "Newest first",
};

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const STATUS_ORDER = ["todo", "in_progress", "review"];
const STATUS_LABEL: Record<string, string> = { todo: "To do", in_progress: "In progress", review: "Review" };

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Days late (0 when not late). */
export function daysLate(target: string, today: string): number {
  if (!target || target >= today) return 0;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${target}T00:00:00Z`)) / 86_400_000);
}

export type DueBucket = "overdue" | "review" | "today" | "week" | "later";
export const DUE_BUCKET_LABEL: Record<DueBucket, string> = {
  overdue: "Overdue",
  review: "Waiting for review (date passed)",
  today: "Today",
  week: "Next 7 days",
  later: "Later",
};

/**
 * One rule everywhere (src/lib/tasks/team-health.ts): overdue = open, date
 * passed and NOT waiting for review. Past-date tasks waiting for review get
 * their own bucket, so every overdue count in the CRM agrees.
 */
export function dueBucket(target: string, today: string, status?: string): DueBucket {
  if (target < today) return status === "review" ? "review" : "overdue";
  if (target === today) return "today";
  if (target <= addDays(today, 6)) return "week";
  return "later";
}

/** Title or client name contains the text (any case). */
export function matchesText(t: OpenListTask, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return t.title.toLowerCase().includes(s) || Boolean(t.contact?.name?.toLowerCase().includes(s));
}

export function sortTasks<T extends OpenListTask>(list: T[], by: SortBy): T[] {
  const out = [...list];
  const byDue = (a: T, b: T) => a.target_date.localeCompare(b.target_date);
  const byPrio = (a: T, b: T) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
  if (by === "due") out.sort((a, b) => byDue(a, b) || byPrio(a, b));
  else if (by === "priority") out.sort((a, b) => byPrio(a, b) || byDue(a, b));
  else if (by === "client")
    out.sort((a, b) => {
      const an = a.contact?.name || "";
      const bn = b.contact?.name || "";
      if (!an !== !bn) return an ? -1 : 1; // no client last
      return an.localeCompare(bn) || byDue(a, b);
    });
  else out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out;
}

export interface TaskGroup<T> {
  key: string;
  label: string;
  tasks: T[];
}

/** Groups in a sensible order; the tasks inside keep the order they came in. */
export function groupTasks<T extends OpenListTask>(list: T[], by: GroupBy, today: string): TaskGroup<T>[] {
  if (by === "none") return [{ key: "all", label: "", tasks: list }];
  const map = new Map<string, TaskGroup<T>>();
  for (const t of list) {
    let key: string;
    let label: string;
    if (by === "due") {
      key = dueBucket(t.target_date, today, t.status);
      label = DUE_BUCKET_LABEL[key as DueBucket];
    } else if (by === "person") {
      key = t.assignee_id ?? "none";
      label = t.assignee?.full_name || "Nobody";
    } else if (by === "client") {
      key = t.contact?.id ?? "none";
      label = t.contact?.name || "No client";
    } else {
      key = t.status;
      label = STATUS_LABEL[t.status] ?? t.status;
    }
    if (!map.has(key)) map.set(key, { key, label, tasks: [] });
    map.get(key)!.tasks.push(t);
  }
  const groups = [...map.values()];
  if (by === "due") {
    const order: string[] = ["overdue", "review", "today", "week", "later"];
    groups.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  } else if (by === "status") {
    groups.sort((a, b) => STATUS_ORDER.indexOf(a.key) - STATUS_ORDER.indexOf(b.key));
  } else {
    // People and clients: A–Z, "Nobody" / "No client" last.
    groups.sort((a, b) => (a.key === "none" ? 1 : 0) - (b.key === "none" ? 1 : 0) || a.label.localeCompare(b.label));
  }
  return groups;
}

/** One CSV cell: quoted when needed; a leading = + - @ is defused for spreadsheets. */
function cell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function tasksToCsv(list: OpenListTask[], today: string): string {
  const head = ["Task", "Client", "Person", "Status", "Priority", "Due date", "Days late", "Legal due date", "Created"];
  const rows = list.map((t) => [
    t.title,
    t.contact?.name ?? "",
    t.assignee?.full_name ?? "",
    STATUS_LABEL[t.status] ?? t.status,
    t.priority,
    t.target_date,
    daysLate(t.target_date, today) || "",
    t.legal_due_date ?? "",
    t.created_at.slice(0, 10),
  ]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
