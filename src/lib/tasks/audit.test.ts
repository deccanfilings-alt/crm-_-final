import { describe, expect, it } from "vitest";
import { auditRange, filterAuditRows, finishedLate, groupByClient, summarizeTeam, type AuditTask } from "./audit";

const TODAY = "2026-12-10";
const t = (id: string, who: string | null, extra: Partial<AuditTask> = {}): AuditTask => ({
  id,
  title: `Task ${id}`,
  status: "todo",
  priority: "normal",
  target_date: TODAY,
  assignee_id: who,
  assignee: who ? { full_name: who === "u1" ? "Suresh" : "Meena" } : null,
  ...extra,
});

describe("summarizeTeam", () => {
  it("counts open, carried, done, late and not audited per person", () => {
    const open = [t("a", "u1", { target_date: "2026-12-01" }), t("b", "u1"), t("c", "u2", { audited_at: "2026-12-10T05:00:00Z" })];
    const done = [
      t("d", "u1", { status: "completed", target_date: "2026-12-05", completed_at: "2026-12-08T06:00:00Z" }), // late
      t("e", "u2", { status: "completed", target_date: "2026-12-09", completed_at: "2026-12-09T06:00:00Z" }),
    ];
    const [u1, u2] = summarizeTeam(open, done, TODAY);
    expect(u1).toMatchObject({ name: "Suresh", open: 2, carried: 1, done: 1, doneLate: 1, unaudited: 3 });
    expect(u2).toMatchObject({ name: "Meena", open: 1, carried: 0, done: 1, doneLate: 0, unaudited: 1 });
  });

  it("adds up time on tasks done in the range and counts those without a time", () => {
    const done = [
      t("a", "u1", { status: "completed", completed_at: "2026-12-10T05:00:00Z", time_spent_minutes: 30 }),
      t("b", "u1", { status: "completed", completed_at: "2026-12-10T06:00:00Z", time_spent_minutes: 90 }),
      t("c", "u1", { status: "completed", completed_at: "2026-12-10T07:00:00Z" }),
    ];
    // Open tasks don't count towards time, even if one has minutes.
    const open = [t("d", "u1", { time_spent_minutes: 999 })];
    expect(summarizeTeam(open, done, TODAY)[0]).toMatchObject({ minutes: 120, noTime: 1 });
  });

  it("puts people who need attention first", () => {
    const open = [t("x", "u2"), ...["1", "2", "3"].map((i) => t(i, "u1", { target_date: "2026-12-01" }))];
    const list = summarizeTeam(open, [], TODAY);
    expect(list[0]).toMatchObject({ userId: "u1", needsAttention: true });
    expect(list[1].needsAttention).toBe(false);
  });

  it("unassigned tasks get their own line", () => {
    expect(summarizeTeam([t("a", null)], [], TODAY)[0]).toMatchObject({ userId: "none", name: "Unassigned" });
  });
});

describe("finishedLate", () => {
  it("uses the India day of finishing", () => {
    // 11:30 PM IST on the 5th is still the 5th
    expect(finishedLate({ target_date: "2026-12-05", completed_at: "2026-12-05T18:00:00Z" })).toBe(false);
    // 12:30 AM IST on the 6th is late
    expect(finishedLate({ target_date: "2026-12-05", completed_at: "2026-12-05T19:00:00Z" })).toBe(true);
    expect(finishedLate({ target_date: "2026-12-05", completed_at: null })).toBe(false);
  });
});

describe("filterAuditRows", () => {
  const rows = [
    t("a", "u1", { priority: "urgent", contact: { name: "Ravi Kumar" } }),
    t("b", "u2", { audited_at: "2026-12-10T05:00:00Z", job: { service_name: "GST return" } }),
    t("c", "u1"),
  ];
  it("filters by person, audited, priority and search", () => {
    expect(filterAuditRows(rows, { person: "u1" }).map((r) => r.id)).toEqual(["a", "c"]);
    expect(filterAuditRows(rows, { audited: "yes" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterAuditRows(rows, { audited: "no" }).map((r) => r.id)).toEqual(["a", "c"]);
    expect(filterAuditRows(rows, { priority: "urgent" }).map((r) => r.id)).toEqual(["a"]);
    expect(filterAuditRows(rows, { query: "gst" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterAuditRows(rows, { query: "meena" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterAuditRows(rows, {}).length).toBe(3);
  });
});

describe("auditRange", () => {
  it("weeks start Monday; months are calendar months", () => {
    // 10 Dec 2026 is a Thursday
    expect(auditRange("this_week", "2026-12-10")).toEqual({ from: "2026-12-07", to: "2026-12-10" });
    expect(auditRange("last_week", "2026-12-10")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(auditRange("this_month", "2026-12-10")).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    expect(auditRange("last_month", "2026-12-10")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(auditRange("last_month", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    // On a Monday, this week is just today
    expect(auditRange("this_week", "2026-12-07")).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });
});

describe("groupByClient", () => {
  it("groups by client, A to Z, no client last", () => {
    const g = groupByClient([
      t("a", "u1", { contact: { name: "Zed" } }),
      t("b", "u1"),
      t("c", "u2", { contact: { name: "Anil" } }),
      t("d", "u2", { contact: { name: "Zed" } }),
    ]);
    expect(g.map((x) => [x.client, x.rows.map((r) => r.id)])).toEqual([
      ["Anil", ["c"]],
      ["Zed", ["a", "d"]],
      ["No client", ["b"]],
    ]);
  });
});
