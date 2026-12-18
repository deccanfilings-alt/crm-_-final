// Tasks on a job (the job screen's Tasks section; GET /api/jobs/:id/tasks).
// Open tasks first (soonest date first), then finished ones (latest first).
// Cancelled tasks are left out. "Overdue" is the one rule used everywhere:
// open, its date has passed, and not waiting for a review (team-health.ts).
import { isOverdue } from "@/lib/tasks/team-health";

export interface JobTask {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  target_date: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
  requires_review: boolean | null;
  completed_at: string | null;
}

export interface JobTaskList {
  open: JobTask[];
  done: JobTask[];
  overdue: number;
}

export function splitJobTasks(rows: JobTask[], today: string): JobTaskList {
  const live = rows.filter((t) => t.status !== "cancelled");
  const open = live
    .filter((t) => t.status !== "completed")
    .sort((a, b) => (a.target_date ?? "9999").localeCompare(b.target_date ?? "9999") || a.title.localeCompare(b.title));
  const done = live
    .filter((t) => t.status === "completed")
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
  const overdue = open.filter((t) => t.target_date && isOverdue({ status: t.status, target_date: t.target_date }, today)).length;
  return { open, done, overdue };
}

export function jobTaskOverdue(t: JobTask, today: string): boolean {
  return t.status !== "completed" && !!t.target_date && isOverdue({ status: t.status, target_date: t.target_date }, today);
}

export const TASK_STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  completed: "Done",
};
