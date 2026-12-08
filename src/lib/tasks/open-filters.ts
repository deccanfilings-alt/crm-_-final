/**
 * Filters for Tasks -> "All open" (GET /api/action-items?open=true).
 *   assignee = <user id> | "me"     whose tasks (staff only ever see their own: RLS)
 *   contact  = <contact id>         one client
 *   status   = todo | in_progress | review
 *   due      = overdue | today | week | later   (by target_date, IST days)
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN_STATUSES = ["todo", "in_progress", "review"] as const;
export const DUE_FILTERS = ["overdue", "today", "week", "later"] as const;

export interface OpenTaskFilters {
  assignee?: string;
  contact?: string;
  status?: (typeof OPEN_STATUSES)[number];
  /** target_date < before */
  before?: string;
  /** target_date >= from */
  from?: string;
  /** target_date <= to */
  to?: string;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** `today` is the IST day (YYYY-MM-DD). */
export function openTaskFilters(params: URLSearchParams, userId: string, today: string): OpenTaskFilters | { error: string } {
  const f: OpenTaskFilters = {};
  const assignee = params.get("assignee");
  if (assignee) {
    if (assignee === "me") f.assignee = userId;
    else if (UUID_RE.test(assignee)) f.assignee = assignee;
    else return { error: "Invalid person" };
  }
  const contact = params.get("contact");
  if (contact) {
    if (!UUID_RE.test(contact)) return { error: "Invalid client" };
    f.contact = contact;
  }
  const status = params.get("status");
  if (status) {
    if (!(OPEN_STATUSES as readonly string[]).includes(status)) return { error: "Invalid status" };
    f.status = status as OpenTaskFilters["status"];
  }
  const due = params.get("due");
  if (due) {
    if (due === "overdue") f.before = today;
    else if (due === "today") f.from = f.to = today;
    else if (due === "week") {
      f.from = today;
      f.to = addDays(today, 6);
    } else if (due === "later") f.from = addDays(today, 7);
    else return { error: "Invalid due filter" };
  }
  return f;
}
