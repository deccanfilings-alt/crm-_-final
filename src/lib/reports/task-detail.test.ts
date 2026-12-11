import { describe, expect, it } from "vitest";
import { buildDetailRows, clientsCsv, detailCsv, summarizeClients, taskOutcome, type DetailTask } from "./task-detail";

const TODAY = "2026-12-11";
const task = (over: Partial<DetailTask>): DetailTask => ({
  id: "t",
  title: "Task",
  status: "todo",
  priority: "medium",
  target_date: "2026-12-10",
  completed_at: null,
  assignee_id: "u1",
  person: "Asha",
  client: "Acme",
  service: null,
  time_spent_minutes: null,
  audited: false,
  moves: 0,
  ...over,
});

describe("taskOutcome", () => {
  it("done on time / late by the India day", () => {
    // 10 Dec 22:00 India = 16:30 UTC, still the due day.
    expect(taskOutcome(task({ status: "completed", completed_at: "2026-12-10T16:30:00Z" }), TODAY)).toEqual({ outcome: "on_time", daysLate: 0 });
    // 11 Dec 00:30 India.
    expect(taskOutcome(task({ status: "completed", completed_at: "2026-12-10T19:00:00Z" }), TODAY)).toEqual({ outcome: "late", daysLate: 1 });
  });

  it("open past due is carried forward; due later is open", () => {
    expect(taskOutcome(task({ target_date: "2026-12-01" }), TODAY)).toEqual({ outcome: "carried", daysLate: 10 });
    expect(taskOutcome(task({ target_date: TODAY }), TODAY).outcome).toBe("open");
    expect(taskOutcome(task({ status: "cancelled" }), TODAY).outcome).toBe("cancelled");
  });
});

describe("client summary", () => {
  const rows = buildDetailRows(
    [
      task({ id: "1", client: "Zed", status: "completed", completed_at: "2026-12-05T06:00:00Z", time_spent_minutes: 30, service: "GST" }),
      task({ id: "2", client: "Acme", status: "completed", completed_at: "2026-12-11T06:00:00Z", time_spent_minutes: 90 }),
      task({ id: "3", client: "Acme", person: "Ravi", target_date: "2026-12-01" }),
      task({ id: "4", client: null, status: "completed", completed_at: "2026-12-02T06:00:00Z" }),
      task({ id: "5", client: "Acme", status: "cancelled" }),
    ],
    TODAY,
  );

  it("sorts rows by client, no client last", () => {
    expect(rows.map((r) => r.id)).toEqual(["3", "2", "5", "1", "4"]);
    expect(rows.find((r) => r.id === "2")).toMatchObject({ outcome: "late", days_late: 1, done_on: "2026-12-11" });
  });

  it("totals per client", () => {
    const c = summarizeClients(rows);
    expect(c.map((x) => x.client)).toEqual(["Acme", "Zed", "No client"]);
    expect(c[0]).toMatchObject({ tasks: 3, done: 1, late: 1, carried: 1, cancelled: 1, minutes: 90, no_time: 0, people: ["Ravi", "Asha"] });
    expect(c[1]).toMatchObject({ done: 1, minutes: 30, services: ["GST"] });
    expect(c[2]).toMatchObject({ done: 1, no_time: 1 });
  });

  it("CSV has readable results and times", () => {
    const csv = detailCsv(rows);
    expect(csv.split("\n")[0]).toContain("Client,Task,Service,Person");
    expect(csv).toContain("Carried forward");
    expect(csv).toContain("1 h 30 min");
    expect(clientsCsv(summarizeClients(rows))).toContain("Acme,3,1,1,1,0,1,1 h 30 min,90,0");
  });
});
