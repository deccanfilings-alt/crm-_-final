import { describe, expect, it } from "vitest";

import { jobTaskOverdue, splitJobTasks, type JobTask } from "./job-tasks";

const t = (over: Partial<JobTask>): JobTask => ({
  id: over.id ?? "t",
  title: over.title ?? "Task",
  status: "todo",
  priority: "normal",
  target_date: "2026-12-18",
  assignee_id: null,
  assignee_name: null,
  requires_review: false,
  completed_at: null,
  ...over,
});

const TODAY = "2026-12-18";

describe("splitJobTasks", () => {
  it("puts open tasks first by date, done ones latest first, and drops cancelled", () => {
    const out = splitJobTasks(
      [
        t({ id: "later", target_date: "2026-12-25" }),
        t({ id: "done-old", status: "completed", completed_at: "2026-12-01T10:00:00Z" }),
        t({ id: "late", target_date: "2026-12-10" }),
        t({ id: "gone", status: "cancelled" }),
        t({ id: "done-new", status: "completed", completed_at: "2026-12-17T10:00:00Z" }),
        t({ id: "nodate", target_date: null }),
      ],
      TODAY,
    );
    expect(out.open.map((x) => x.id)).toEqual(["late", "later", "nodate"]);
    expect(out.done.map((x) => x.id)).toEqual(["done-new", "done-old"]);
    expect(out.overdue).toBe(1);
  });

  it("uses the one overdue rule: a task waiting for review is never overdue", () => {
    const review = t({ status: "review", target_date: "2026-12-01" });
    const late = t({ status: "in_progress", target_date: "2026-12-01" });
    expect(jobTaskOverdue(review, TODAY)).toBe(false);
    expect(jobTaskOverdue(late, TODAY)).toBe(true);
    expect(jobTaskOverdue(t({ target_date: TODAY }), TODAY)).toBe(false);
    expect(jobTaskOverdue(t({ status: "completed", target_date: "2026-12-01" }), TODAY)).toBe(false);
    expect(splitJobTasks([review, late], TODAY).overdue).toBe(1);
  });
});
