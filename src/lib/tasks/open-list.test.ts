import { describe, expect, it } from "vitest";
import { daysLate, dueBucket, groupTasks, matchesText, sortTasks, tasksToCsv, type OpenListTask } from "./open-list";

const T = "2026-12-14";
const t = (id: string, extra: Partial<OpenListTask> = {}): OpenListTask => ({
  id,
  title: `Task ${id}`,
  status: "todo",
  priority: "normal",
  target_date: T,
  created_at: "2026-12-01T10:00:00Z",
  ...extra,
});

describe("dueBucket / daysLate", () => {
  it("buckets by date", () => {
    expect(dueBucket("2026-12-10", T)).toBe("overdue");
    expect(dueBucket(T, T)).toBe("today");
    expect(dueBucket("2026-12-20", T)).toBe("week");
    expect(dueBucket("2026-12-21", T)).toBe("later");
  });
  it("a task waiting for review is not counted as overdue (same rule as the Team page)", () => {
    expect(dueBucket("2026-12-10", T, "review")).toBe("review");
    expect(dueBucket(T, T, "review")).toBe("today");
    expect(dueBucket("2026-12-10", T, "todo")).toBe("overdue");
  });
  it("counts days late", () => {
    expect(daysLate("2026-12-10", T)).toBe(4);
    expect(daysLate(T, T)).toBe(0);
  });
});

describe("matchesText", () => {
  it("matches title or client", () => {
    const x = t("1", { title: "GSTR-3B Nov", contact: { id: "c", name: "Ravi Traders" } });
    expect(matchesText(x, "gstr")).toBe(true);
    expect(matchesText(x, "ravi")).toBe(true);
    expect(matchesText(x, "zzz")).toBe(false);
    expect(matchesText(x, " ")).toBe(true);
  });
});

describe("sortTasks", () => {
  const list = [
    t("a", { target_date: "2026-12-12", priority: "low", contact: { id: "1", name: "Zed" }, created_at: "2026-12-03" }),
    t("b", { target_date: "2026-12-10", priority: "normal", created_at: "2026-12-05" }),
    t("c", { target_date: "2026-12-12", priority: "urgent", contact: { id: "2", name: "Amar" }, created_at: "2026-12-01" }),
  ];
  it("due, then priority", () => expect(sortTasks(list, "due").map((x) => x.id)).toEqual(["b", "c", "a"]));
  it("priority, then due", () => expect(sortTasks(list, "priority").map((x) => x.id)).toEqual(["c", "b", "a"]));
  it("client A-Z, no client last", () => expect(sortTasks(list, "client").map((x) => x.id)).toEqual(["c", "a", "b"]));
  it("newest first", () => expect(sortTasks(list, "newest").map((x) => x.id)).toEqual(["b", "a", "c"]));
});

describe("groupTasks", () => {
  it("by due in a fixed order", () => {
    const g = groupTasks([t("1", { target_date: "2026-12-30" }), t("2", { target_date: "2026-12-01" }), t("3")], "due", T);
    expect(g.map((x) => [x.label, x.tasks.length])).toEqual([
      ["Overdue", 1],
      ["Today", 1],
      ["Later", 1],
    ]);
  });
  it("by person A-Z with Nobody last", () => {
    const g = groupTasks(
      [t("1", { assignee_id: "u2", assignee: { full_name: "Sita" } }), t("2"), t("3", { assignee_id: "u1", assignee: { full_name: "Anil" } })],
      "person",
      T,
    );
    expect(g.map((x) => x.label)).toEqual(["Anil", "Sita", "Nobody"]);
  });
  it("by status in workflow order", () => {
    const g = groupTasks([t("1", { status: "review" }), t("2", { status: "todo" }), t("3", { status: "in_progress" })], "status", T);
    expect(g.map((x) => x.label)).toEqual(["To do", "In progress", "Review"]);
  });
  it("none: one group", () => expect(groupTasks([t("1"), t("2")], "none", T)).toHaveLength(1));
});

describe("tasksToCsv", () => {
  it("quotes, defuses formulas and counts days late", () => {
    const csv = tasksToCsv([t("1", { title: '=SUM(A1), "x"', target_date: "2026-12-12", contact: { id: "c", name: "A, B" } })], T);
    const [head, row] = csv.trim().split("\r\n");
    expect(head).toBe("Task,Client,Person,Status,Priority,Due date,Days late,Legal due date,Created");
    expect(row).toBe(`"'=SUM(A1), ""x""","A, B",,To do,normal,2026-12-12,2,,2026-12-01`);
  });
});
