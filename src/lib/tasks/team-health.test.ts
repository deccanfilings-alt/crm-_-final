import { describe, expect, it } from "vitest";

import { bornLate, daysBefore, istDay, isOverdue, onTimeFigure, personHealth, summaryLists, teamSummary, type HealthTask } from "./team-health";

const TODAY = "2026-12-14";
let n = 0;
function task(p: Partial<HealthTask>): HealthTask {
  n++;
  return {
    id: `t${n}`,
    assignee_id: "u1",
    status: "pending",
    target_date: TODAY,
    created_at: "2026-12-01T05:00:00Z",
    completed_at: null,
    ...p,
  };
}

describe("istDay", () => {
  it("uses India time, not UTC", () => {
    expect(istDay("2026-12-13T19:00:00Z")).toBe("2026-12-14"); // 00:30 IST
    expect(istDay("2026-12-13T18:00:00Z")).toBe("2026-12-13"); // 23:30 IST
  });
});

describe("bornLate", () => {
  it("is true only when created after its date had passed", () => {
    expect(bornLate({ created_at: "2026-12-10T05:00:00Z", target_date: "2026-12-05" })).toBe(true);
    expect(bornLate({ created_at: "2026-12-05T05:00:00Z", target_date: "2026-12-05" })).toBe(false);
  });
});

describe("isOverdue", () => {
  it("leaves out tasks waiting for review, closed tasks and today's", () => {
    expect(isOverdue({ status: "pending", target_date: "2026-12-10" }, TODAY)).toBe(true);
    expect(isOverdue({ status: "review", target_date: "2026-12-10" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "completed", target_date: "2026-12-10" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "pending", target_date: TODAY }, TODAY)).toBe(false);
  });
});

describe("personHealth", () => {
  const from = daysBefore(TODAY, 6);
  it("counts on time, late and leaves out born-late tasks", () => {
    const p = personHealth(
      [
        task({ status: "completed", target_date: "2026-12-12", completed_at: "2026-12-12T10:00:00Z" }), // on time
        task({ status: "completed", target_date: "2026-12-10", completed_at: "2026-12-13T10:00:00Z" }), // 3 days late
        task({ status: "completed", target_date: "2026-12-01", created_at: "2026-12-11T05:00:00Z", completed_at: "2026-12-12T10:00:00Z" }), // born late
        task({ status: "completed", target_date: "2026-12-01", completed_at: "2026-11-30T10:00:00Z" }), // outside the period
      ],
      TODAY,
      from,
      TODAY,
    );
    expect(p.completed_count).toBe(2);
    expect(p.completed_on_time).toBe(1);
    expect(p.left_out_count).toBe(1);
    expect(p.avg_days_late).toBe(1.5);
  });

  it("splits open work into overdue, review and due today", () => {
    const p = personHealth(
      [
        task({ target_date: "2026-12-01" }),
        task({ target_date: "2026-12-05" }),
        task({ status: "review", target_date: "2026-12-01" }),
        task({ target_date: TODAY }),
        task({ status: "cancelled", target_date: "2026-12-01" }),
      ],
      TODAY,
      from,
      TODAY,
    );
    expect(p).toMatchObject({ open_count: 4, overdue_count: 2, review_count: 1, due_today_count: 1, oldest_overdue_date: "2026-12-01" });
  });
});

describe("onTimeFigure", () => {
  it("gives no percentage when too few are finished", () => {
    expect(onTimeFigure(0, 0)).toEqual({ pct: null, text: "nothing finished yet" });
    expect(onTimeFigure(0, 4)).toEqual({ pct: null, text: "0 of 4 on time (too few to tell)" });
    expect(onTimeFigure(4, 5)).toEqual({ pct: 80, text: "4 of 5 on time" });
  });
});

describe("teamSummary", () => {
  it("counts overdue, old, review, left and unassigned", () => {
    const members = new Set(["u1"]);
    const tasks = [
      task({ target_date: "2026-12-10" }), // overdue
      task({ target_date: "2026-11-20" }), // overdue + old
      task({ status: "review", target_date: "2026-11-20" }), // review only
      task({ assignee_id: "gone", target_date: "2026-12-10" }), // overdue + left
      task({ assignee_id: null }), // unassigned
      task({ status: "completed", target_date: "2026-11-01" }), // closed: nothing
    ];
    expect(teamSummary(tasks, members, TODAY)).toEqual({ open: 5, overdue: 3, overdue_old: 1, review: 1, left: 1, unassigned: 1 });
    expect(summaryLists(tasks[1], members, TODAY)).toEqual(["overdue", "overdue_old"]);
  });
});
