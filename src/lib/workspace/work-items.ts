// What the Workspace app's picker shows (GET /api/workspace/work): jobs,
// tasks and clients in one shape. Pure: database rows in, items out.

export type WorkKind = "job" | "task" | "client";

export interface WorkItem {
  kind: WorkKind;
  id: string;
  /** Main line: the service, the task title, or the client's name. */
  title: string;
  /** Second line: order and stage / status and job / phone. */
  detail: string;
  client_name: string | null;
  /** Sent with activity so time adds up per client. */
  contact_id: string | null;
  /** A task's job, so its time counts for the job too. */
  job_id: string | null;
  due_date: string | null;
  /** Jobs only: the order (download folders are named after it). */
  website_order_id: string | null;
  /** Assigned to me (jobs, tasks) or handled by me (clients). */
  mine: boolean;
}

type Row = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown): Row | null => (Array.isArray(v) ? ((v[0] as Row) ?? null) : ((v as Row) ?? null));
const clientOf = (v: unknown): string | null => {
  const c = one(v);
  return c ? str(c.company) || str(c.name) : null;
};
const words = (s: string | null) => (s ? s.replace(/_/g, " ") : null);

const TASK_STATUS: Record<string, string> = { todo: "To do", in_progress: "In progress", review: "Review", completed: "Done", cancelled: "Cancelled" };

export function toWorkItems(kind: WorkKind, rows: Row[], me: string): WorkItem[] {
  return rows.map((r) => {
    if (kind === "job") {
      return {
        kind,
        id: String(r.id),
        title: str(r.service_name) ?? "Job",
        detail: [str(r.website_order_id), words(str(r.stage))].filter(Boolean).join(" · "),
        client_name: clientOf(r.contact),
        contact_id: str(r.contact_id),
        job_id: String(r.id),
        due_date: str(r.due_date),
        website_order_id: str(r.website_order_id),
        mine: r.assignee_id === me,
      };
    }
    if (kind === "task") {
      const job = one(r.job);
      return {
        kind,
        id: String(r.id),
        title: str(r.title) ?? "Task",
        detail: [TASK_STATUS[String(r.status)] ?? words(str(r.status)), str(job?.service_name)].filter(Boolean).join(" · "),
        client_name: clientOf(r.contact),
        contact_id: str(r.contact_id),
        job_id: str(r.job_id),
        due_date: str(r.target_date),
        website_order_id: null,
        mine: r.assignee_id === me,
      };
    }
    const name = str(r.company) || str(r.name) || str(r.phone) || "Client";
    const other = str(r.company) && str(r.name) ? str(r.name) : null;
    return {
      kind,
      id: String(r.id),
      title: name,
      detail: [other, str(r.phone)].filter(Boolean).join(" · "),
      client_name: name,
      contact_id: String(r.id),
      job_id: null,
      due_date: null,
      website_order_id: null,
      mine: r.handled_by === me,
    };
  });
}
