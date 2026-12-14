import { describe, expect, it } from "vitest";
import { buildReport, filedDay, onTimeRate, type ReportTask } from "./report";

const T = "2026-12-14";
const task = (x: Partial<ReportTask>): ReportTask => ({
  status: "todo",
  legal_due_date: "2026-12-11",
  compliance_type_id: "g1",
  assignee_id: "u1",
  ...x,
});

describe("filedDay", () => {
  it("prefers filed_on, else the IST day it was done", () => {
    expect(filedDay(task({ status: "completed", filed_on: "2026-12-10", completed_at: "2026-12-12T05:00:00Z" }))).toBe("2026-12-10");
    // 11 Dec 20:00 UTC is 12 Dec in India
    expect(filedDay(task({ status: "completed", completed_at: "2026-12-11T20:00:00Z" }))).toBe("2026-12-12");
    expect(filedDay(task({}))).toBeNull();
  });
});

describe("buildReport", () => {
  const r = buildReport(
    [
      task({ status: "completed", filed_on: "2026-12-10" }), // on time
      task({ status: "completed", filed_on: "2026-12-11" }), // on the day: on time
      task({ status: "completed", filed_on: "2026-12-13", assignee_id: "u2" }), // late
      task({ status: "in_progress" }), // open, overdue (legal 11 < 14)
      task({ legal_due_date: "2026-12-20", compliance_type_id: "g2", assignee_id: "u2" }), // open, not overdue
      task({ status: "cancelled" }), // ignored
    ],
    T,
  );
  it("counts overall", () => expect(r.overall).toEqual({ key: "all", total: 5, on_time: 2, late: 1, open: 2, overdue: 1 }));
  it("by filing, biggest first", () => expect(r.byType.map((l) => [l.key, l.total])).toEqual([["g1", 4], ["g2", 1]]));
  it("by person", () => expect(r.byPerson.find((l) => l.key === "u2")).toMatchObject({ total: 2, late: 1, open: 1 }));
  it("on-time rate of those filed", () => {
    expect(onTimeRate(r.overall)).toBe(67);
    expect(onTimeRate({ key: "x", total: 1, on_time: 0, late: 0, open: 1, overdue: 0 })).toBeNull();
  });
});
