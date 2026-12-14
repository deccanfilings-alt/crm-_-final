import { describe, expect, it } from "vitest";
import { daysBetween, groupMyDay, lateLabel, matchesSearch, moveChoices, movedDueAt, type MyDayTask } from "./my-day";

const t = (id: string, target_date: string, extra: Partial<MyDayTask> = {}): MyDayTask => ({
  id,
  title: `Task ${id}`,
  status: "todo",
  priority: "normal",
  target_date,
  ...extra,
});

const TODAY = "2026-12-09";

describe("groupMyDay", () => {
  it("a past task waiting for review sits under today, not with the late ones", () => {
    const g = groupMyDay([t("r", "2026-12-01", { status: "review" }), t("l", "2026-12-01")], TODAY);
    expect(g.carried.map((x) => x.id)).toEqual(["l"]);
    expect(g.today.map((x) => x.id)).toEqual(["r"]);
  });

  it("carries open tasks from earlier days forward, oldest first", () => {
    const g = groupMyDay([t("b", "2026-12-08"), t("a", "2026-12-01"), t("c", TODAY), t("d", "2026-12-12")], TODAY);
    expect(g.carried.map((x) => x.id)).toEqual(["a", "b"]);
    expect(g.today.map((x) => x.id)).toEqual(["c"]);
    expect(g.week.map((x) => x.id)).toEqual(["d"]);
  });

  it("splits the days ahead into the next 7 days and later", () => {
    const g = groupMyDay([t("far", "2026-12-17"), t("edge", "2026-12-16"), t("tomorrow", "2026-12-10")], TODAY);
    expect(g.week.map((x) => x.id)).toEqual(["tomorrow", "edge"]);
    expect(g.later.map((x) => x.id)).toEqual(["far"]);
  });

  it("leaves out finished and cancelled tasks", () => {
    const g = groupMyDay(
      [t("done", "2026-12-01", { status: "completed" }), t("x", "2026-12-01", { status: "cancelled" }), t("open", "2026-12-01", { status: "in_progress" })],
      TODAY,
    );
    expect(g.carried.map((x) => x.id)).toEqual(["open"]);
  });

  it("does not change the due date of carried tasks", () => {
    const g = groupMyDay([t("a", "2026-12-01")], TODAY);
    expect(g.carried[0].target_date).toBe("2026-12-01");
  });

  it("sorts today by priority, then time", () => {
    const g = groupMyDay(
      [
        t("low", TODAY, { priority: "low" }),
        t("late", TODAY, { priority: "high", due_at: "2026-12-09T12:00:00Z" }),
        t("early", TODAY, { priority: "high", due_at: "2026-12-09T05:00:00Z" }),
        t("urgent", TODAY, { priority: "urgent" }),
      ],
      TODAY,
    );
    expect(g.today.map((x) => x.id)).toEqual(["urgent", "early", "late", "low"]);
  });

  it("on the same old day, the more urgent carried task comes first", () => {
    const g = groupMyDay([t("n", "2026-12-05"), t("u", "2026-12-05", { priority: "urgent" })], TODAY);
    expect(g.carried.map((x) => x.id)).toEqual(["u", "n"]);
  });

  it("search filters every group by task, client or service", () => {
    const tasks = [
      t("a", "2026-12-01", { contact: { name: "Ravi Kumar" } }),
      t("b", TODAY, { job: { service_name: "GST return" } }),
      t("c", "2026-12-20", { title: "Collect Form 16" }),
    ];
    expect(groupMyDay(tasks, TODAY, "ravi").carried.map((x) => x.id)).toEqual(["a"]);
    expect(groupMyDay(tasks, TODAY, "gst").today.map((x) => x.id)).toEqual(["b"]);
    const g = groupMyDay(tasks, TODAY, "form 16");
    expect([g.carried.length, g.today.length, g.later.length]).toEqual([0, 0, 1]);
  });
});

describe("helpers", () => {
  it("counts days and labels lateness", () => {
    expect(daysBetween("2026-11-30", "2026-12-02")).toBe(2);
    expect(lateLabel("2026-12-08", TODAY)).toBe("1 day late");
    expect(lateLabel("2026-12-03", TODAY)).toBe("6 days late");
    expect(lateLabel(TODAY, TODAY)).toBe("");
    expect(lateLabel("2026-12-10", TODAY)).toBe("");
  });

  it("empty search matches everything; missing fields don't crash", () => {
    expect(matchesSearch(t("a", TODAY), "  ")).toBe(true);
    expect(matchesSearch(t("a", TODAY, { contact: null, job: null }), "ravi")).toBe(false);
  });

  it("moving a timed task keeps the same India time", () => {
    // 4:00 PM IST on 8 Dec -> 4:00 PM IST on 12 Dec
    expect(movedDueAt("2026-12-08T10:30:00.000Z", "2026-12-12")).toBe("2026-12-12T10:30:00.000Z");
    expect(movedDueAt(null, "2026-12-12")).toBeNull();
  });
});

describe("moveChoices", () => {
  it("Saturday: tomorrow skips Sunday, so it equals next Monday (shown once)", () => {
    // 19 Dec 2026 is a Saturday
    expect(moveChoices("2026-12-19")).toEqual([
      { label: "Tomorrow", date: "2026-12-21" },
      { label: "In a week", date: "2026-12-26" },
    ]);
  });
  it("Wednesday: tomorrow, next Monday, a week on", () => {
    expect(moveChoices("2026-12-16")).toEqual([
      { label: "Tomorrow", date: "2026-12-17" },
      { label: "Next Monday", date: "2026-12-21" },
      { label: "In a week", date: "2026-12-23" },
    ]);
  });
  it("Monday: next Monday is a week on (shown once)", () => {
    expect(moveChoices("2026-12-14").map((c) => c.label)).toEqual(["Tomorrow", "Next Monday"]);
  });
});
