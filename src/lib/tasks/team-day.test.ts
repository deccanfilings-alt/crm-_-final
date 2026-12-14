import { describe, expect, it } from "vitest";

import { buildTeamDay, completedOn, kindOf, rowLabel, type TeamDayTask } from "./team-day";

const DAY = "2026-12-12";
const members = [
  { user_id: "asha", full_name: "Asha" },
  { user_id: "ravi", full_name: "Ravi" },
  { user_id: "lead", full_name: "Lead" },
];
let n = 0;
const task = (o: Partial<TeamDayTask>): TeamDayTask => ({
  id: `t${++n}`,
  title: `Task ${n}`,
  status: "todo",
  priority: "normal",
  target_date: DAY,
  assignee_id: "asha",
  ...o,
});

describe("team today", () => {
  it("sorts each task into overdue, due or done (or not this day)", () => {
    const done = completedOn(DAY);
    expect(kindOf(task({ target_date: "2026-12-10" }), DAY, done)).toBe("overdue");
    expect(kindOf(task({}), DAY, done)).toBe("due");
    expect(kindOf(task({ target_date: "2026-12-15" }), DAY, done)).toBeNull();
    // Finished today at 10:00 India time, though it was due earlier.
    expect(kindOf(task({ status: "completed", target_date: "2026-12-09", completed_at: "2026-12-12T04:30:00Z" }), DAY, done)).toBe("done");
    // Finished yesterday: not part of today.
    expect(kindOf(task({ status: "completed", completed_at: "2026-12-11T12:00:00Z" }), DAY, done)).toBeNull();
    expect(kindOf(task({ status: "cancelled" }), DAY, done)).toBeNull();
    // Waiting for review is never "late", even when its date has passed.
    expect(kindOf(task({ status: "review", target_date: "2026-12-10" }), DAY, done)).toBe("due");
  });

  it("shows tasks left from earlier days without going back day by day", () => {
    const tasks = [
      task({ title: "GSTR-3B ABC", target_date: "2026-12-10", assignee_id: "asha" }),
      task({ title: "Call bank", assignee_id: "asha" }),
      task({ title: "ITR Ravi", status: "completed", completed_at: "2026-12-12T06:00:00Z", assignee_id: "lead" }),
      task({ title: "Review me", status: "review", assignee_id: "lead" }),
      task({ title: "Urgent", priority: "urgent", assignee_id: "lead" }),
    ];
    const d = buildTeamDay(tasks, members, DAY, DAY);
    expect(d.totals).toEqual({ overdue: 1, due: 3, done: 1, review: 1 });
    expect(d.attention.map((t) => t.title)).toEqual(["GSTR-3B ABC", "Urgent", "Review me"]);
    expect(d.people[0].member.full_name).toBe("Asha"); // most overdue first
    expect(d.people.find((p) => p.member.user_id === "lead")?.progress).toBeCloseTo(1 / 3);
    expect(d.nothingPlanned.map((m) => m.full_name)).toEqual(["Ravi"]);
    expect(d.noneDone.map((m) => m.full_name)).toEqual(["Asha"]);
    expect(rowLabel(tasks[0], DAY, "overdue")).toBe("2 days late");
  });

  it("filters by person, status, priority and search (client too)", () => {
    const tasks = [
      task({ title: "GST", contact: { name: "Ravi Foods" }, assignee_id: "asha" }),
      task({ title: "TDS", priority: "high", assignee_id: "ravi" }),
    ];
    expect(buildTeamDay(tasks, members, DAY, DAY, { query: "ravi foods" }).people.map((p) => p.member.full_name)).toEqual(["Asha"]);
    expect(buildTeamDay(tasks, members, DAY, DAY, { person: "ravi" }).totals.due).toBe(1);
    const high = buildTeamDay(tasks, members, DAY, DAY, { priority: "high" });
    expect(high.totals.due).toBe(1);
    expect(high.nothingPlanned).toEqual([]); // no "nothing planned" while filtering
  });

  it("a past day: no 'nothing done yet' line; someone who left the team still shows", () => {
    const d = buildTeamDay([task({ assignee_id: "gone", target_date: "2026-12-01" })], members, "2026-12-01", DAY);
    expect(d.noneDone).toEqual([]);
    expect(d.people.some((p) => p.member.user_id === "gone")).toBe(true);
  });
});
