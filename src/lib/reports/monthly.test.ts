import { describe, expect, it } from "vitest";

import { buildMonthlyReport, monthRange, monthlyCsv, pct } from "./monthly";

const A = "user-a";
const B = "user-b";
const range = monthRange("2026-11")!;

describe("monthRange", () => {
  it("covers the India month", () => {
    expect(range).toMatchObject({ first: "2026-11-01", last: "2026-11-30" });
    expect(range.startIso).toBe("2026-10-31T18:30:00.000Z");
    expect(range.endIso).toBe("2026-11-30T18:30:00.000Z");
    expect(monthRange("2026-12")!.endIso).toBe("2026-12-31T18:30:00.000Z");
    expect(monthRange("2026-02")!.last).toBe("2026-02-28");
  });
  it("rejects bad months", () => {
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("Nov 2026")).toBeNull();
  });
});

describe("buildMonthlyReport", () => {
  const base = {
    range,
    today: "2026-12-08",
    people: [
      { user_id: B, name: "Ravi" },
      { user_id: A, name: "Anu" },
    ],
    tasks: [],
    taskEvents: [],
    jobs: [],
    jobEvents: [],
  };

  it("counts tasks due, done, on time and still overdue", () => {
    const [anu] = buildMonthlyReport({
      ...base,
      tasks: [
        // done on the day (India time: 23:00 IST on the 10th)
        { assignee_id: A, status: "completed", target_date: "2026-11-10", completed_at: "2026-11-10T17:30:00Z" },
        // done a day late (00:30 IST on the 11th)
        { assignee_id: A, status: "completed", target_date: "2026-11-10", completed_at: "2026-11-10T19:00:00Z" },
        { assignee_id: A, status: "todo", target_date: "2026-11-20", completed_at: null },
        { assignee_id: A, status: "cancelled", target_date: "2026-11-20", completed_at: null },
        // October task finished in November: done, not due
        { assignee_id: A, status: "completed", target_date: "2026-10-30", completed_at: "2026-11-02T05:00:00Z" },
        // someone outside the list
        { assignee_id: "x", status: "todo", target_date: "2026-11-20", completed_at: null },
      ],
    });
    expect(anu).toMatchObject({ name: "Anu", tasks_due: 3, tasks_done: 3, tasks_on_time: 1, tasks_overdue: 1 });
  });

  it("counts date moves with their reasons, for tasks and jobs", () => {
    const rows = buildMonthlyReport({
      ...base,
      taskEvents: [
        { event: "due_changed", from_value: "2026-11-05", to_value: "2026-11-09", created_at: "2026-11-04T06:00:00Z", assignee_id: A },
        { event: "due_reason", from_value: "client_delay", to_value: "Form 16", created_at: "2026-11-04T06:00:01Z", assignee_id: A },
        // time only: not a move
        { event: "due_changed", from_value: "2026-11-05 2026-11-05 10:00:00+00", to_value: "2026-11-05 2026-11-05 12:00:00+00", created_at: "2026-11-04T07:00:00Z", assignee_id: A },
        // before the reasons feature: a move with no reason
        { event: "due_changed", from_value: "2026-11-12", to_value: "2026-11-15", created_at: "2026-11-11T07:00:00Z", assignee_id: A },
        // October: outside the month
        { event: "due_changed", from_value: "2026-10-12", to_value: "2026-10-15", created_at: "2026-10-11T07:00:00Z", assignee_id: A },
      ],
      jobEvents: [
        { details: { from: "2026-11-20", to: "2026-11-25", reason: "portal_issue" }, created_at: "2026-11-19T07:00:00Z", assignee_id: A },
        // first date set: not a move
        { details: { from: null, to: "2026-11-25" }, created_at: "2026-11-19T07:00:00Z", assignee_id: A },
        { details: { from: "2026-11-20", to: null, reason: "workload" }, created_at: "2026-11-19T07:00:00Z", assignee_id: B },
      ],
    });
    const anu = rows.find((r) => r.user_id === A)!;
    expect(anu.date_moves).toBe(3);
    expect(anu.reasons).toMatchObject({ client_delay: 1, portal_issue: 1, none: 1, workload: 0 });
    const ravi = rows.find((r) => r.user_id === B)!;
    expect(ravi.date_moves).toBe(1);
    expect(ravi.reasons.workload).toBe(1);
  });

  it("counts jobs closed, on time and average days to close", () => {
    const [anu] = buildMonthlyReport({
      ...base,
      jobs: [
        { assignee_id: A, created_at: "2026-11-01T04:00:00Z", closed_at: "2026-11-03T04:00:00Z", due_date: "2026-11-05" },
        { assignee_id: A, created_at: "2026-11-01T04:00:00Z", closed_at: "2026-11-06T04:00:00Z", due_date: "2026-11-05" },
        { assignee_id: A, created_at: "2026-11-01T04:00:00Z", closed_at: "2026-11-02T04:00:00Z", due_date: null },
        { assignee_id: A, created_at: "2026-10-01T04:00:00Z", closed_at: "2026-10-03T04:00:00Z", due_date: null },
        { assignee_id: A, created_at: "2026-11-01T04:00:00Z", closed_at: null, due_date: null },
      ],
    });
    expect(anu).toMatchObject({ jobs_closed: 3, jobs_closed_with_due: 2, jobs_on_time: 1, avg_days_to_close: 2.7 });
  });

  it("adds Workspace time only when given, leaving breaks out", () => {
    const without = buildMonthlyReport(base);
    expect(without[0].active_seconds).toBeNull();
    const withWs = buildMonthlyReport({
      ...base,
      workspace: [
        { user_id: A, category: "portal", active_seconds: 3600 },
        { user_id: A, category: "work", active_seconds: 1800 },
        { user_id: A, category: "break", active_seconds: 900 },
      ],
    });
    expect(withWs[0]).toMatchObject({ active_seconds: 5400, portal_seconds: 3600 });
    expect(withWs[1]).toMatchObject({ active_seconds: 0, portal_seconds: 0 });
  });
});

describe("monthlyCsv", () => {
  it("writes one line per person and leaves Workspace out unless present", () => {
    const rows = buildMonthlyReport({
      range,
      today: "2026-12-08",
      people: [{ user_id: A, name: "=Anu, Sr" }],
      tasks: [{ assignee_id: A, status: "completed", target_date: "2026-11-10", completed_at: "2026-11-09T05:00:00Z" }],
      taskEvents: [],
      jobs: [],
      jobEvents: [],
    });
    const csv = monthlyCsv("2026-11", rows);
    const [head, line] = csv.trim().split("\r\n");
    expect(head).toContain("On time %");
    expect(head).not.toContain("Active hours");
    expect(line.startsWith(`2026-11,"'=Anu, Sr",1,1,1,100,`)).toBe(true);
  });
});

it("pct", () => {
  expect(pct(1, 3)).toBe(33);
  expect(pct(0, 0)).toBeNull();
});
