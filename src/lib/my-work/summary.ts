/**
 * My work: one page per person with what needs them now
 * (docs/work-assignment.md, "My work"). Pure helpers; the API loads rows.
 */

export interface ChatRow {
  id: string;
  status: string;
  last_customer_message_at: string | null;
  last_agent_message_at: string | null;
}

/**
 * A chat waits for a reply when it's open or pending and the client's last
 * message is newer than the last reply a person sent (bots don't count).
 */
export function chatNeedsReply(c: ChatRow): boolean {
  if (c.status !== "open" && c.status !== "pending") return false;
  if (!c.last_customer_message_at) return false;
  if (!c.last_agent_message_at) return true;
  return Date.parse(c.last_customer_message_at) > Date.parse(c.last_agent_message_at);
}

export interface TaskRow {
  id: string;
  target_date: string;
  priority: string;
  due_at?: string | null;
}

const PRIORITY: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Overdue (before today) and today, each by priority then time. */
export function splitTasks<T extends TaskRow>(rows: readonly T[], today: string): { overdue: T[]; today: T[] } {
  const byUrgency = (a: T, b: T) =>
    a.target_date.localeCompare(b.target_date) ||
    (PRIORITY[a.priority] ?? 2) - (PRIORITY[b.priority] ?? 2) ||
    (a.due_at ?? "~").localeCompare(b.due_at ?? "~");
  return {
    overdue: rows.filter((r) => r.target_date < today).sort(byUrgency),
    today: rows.filter((r) => r.target_date === today).sort(byUrgency),
  };
}

export interface JobRow {
  id: string;
  due_date: string | null;
  created_at: string;
}

/** Overdue first, then by due date; jobs with no due date last (oldest first). */
export function sortJobs<T extends JobRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
    if (a.due_date) return -1;
    if (b.due_date) return 1;
    return a.created_at.localeCompare(b.created_at);
  });
}
