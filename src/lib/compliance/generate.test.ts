import { describe, expect, it } from "vitest";
import { isMissingSchema, planComplianceTasks, type PlanInput, type PlanLink, type PlanType } from "./generate";

const GST3B: PlanType = { id: "t3b", account_id: "acc", name: "GSTR-3B (monthly)", rule: { kind: "monthly", day: 20, months_after: 1 }, target_days_before: 3, priority: "normal" };
const ITR: PlanType = { id: "titr", account_id: "acc", name: "ITR – individual / salaried", rule: { kind: "yearly", dates: [{ month: 7, day: 31, years_after_fy_start: 1 }] }, target_days_before: 10, priority: "high", notes: "Ask for Form 16." };

const link = (extra: Partial<PlanLink> = {}): PlanLink => ({
  contact_id: "ravi",
  account_id: "acc",
  compliance_type_id: "t3b",
  assignee_id: null,
  starts_on: "2026-12-01",
  created_by: "lead",
  ...extra,
});

const base = (extra: Partial<PlanInput> = {}): PlanInput => ({
  types: [GST3B, ITR],
  links: [link()],
  handledBy: new Map([["ravi", "meena"]]),
  members: new Map([["acc", new Set(["meena", "lead", "jay"])]]),
  overrides: new Map(),
  existing: new Set(),
  today: "2026-12-13",
  ...extra,
});

describe("planComplianceTasks", () => {
  it("makes one task per period due in the next 40 days, for the Handled by person", () => {
    const p = planComplianceTasks(base());
    expect(p.rows.map((r) => [r.title, r.legal_due_date, r.target_date, r.assignee_id, r.agent_id])).toEqual([
      ["GSTR-3B (monthly) · Nov 2026", "2026-12-20", "2026-12-17", "meena", "lead"],
      ["GSTR-3B (monthly) · Dec 2026", "2027-01-20", "2027-01-16", "meena", "lead"],
    ]);
    expect(p.rows[0]).toMatchObject({ compliance_type_id: "t3b", compliance_period: "2026-11", contact_id: "ravi", status: "todo", source: "compliance" });
    expect(p.rows[0].description).toBe("Legal due date: 20 Dec 2026. Period: Nov 2026.");
  });

  it("skips tasks that already exist, and running twice adds nothing", () => {
    const existing = new Set(["ravi|t3b|2026-11|"]);
    const p = planComplianceTasks(base({ existing }));
    expect(p.rows.map((r) => r.compliance_period)).toEqual(["2026-12"]);
    expect(p.already).toBe(1);
    expect(planComplianceTasks(base({ existing })).rows).toEqual([]);
  });

  it("the person on the filing comes first, then Handled by, then who added it", () => {
    expect(planComplianceTasks(base({ links: [link({ assignee_id: "jay" })] })).rows[0].assignee_id).toBe("jay");
    expect(planComplianceTasks(base({ handledBy: new Map() })).rows[0].assignee_id).toBe("lead");
    // Someone who left the company is skipped.
    expect(planComplianceTasks(base({ links: [link({ assignee_id: "left" })], handledBy: new Map([["ravi", "gone"]]) })).rows[0].assignee_id).toBe("lead");
  });

  it("reports filings with nobody to give the task to", () => {
    const p = planComplianceTasks(base({ links: [link({ created_by: null })], handledBy: new Map() }));
    expect(p.rows).toEqual([]);
    expect(p.unassigned).toEqual([
      { account_id: "acc", contact_id: "ravi", compliance_type_id: "t3b", period: "Nov 2026" },
      { account_id: "acc", contact_id: "ravi", compliance_type_id: "t3b", period: "Dec 2026" },
    ]);
  });

  it("does nothing before the filing's start day", () => {
    const p = planComplianceTasks(base({ links: [link({ starts_on: "2027-01-01" })] }));
    expect(p.rows.map((r) => r.compliance_period)).toEqual(["2026-12"]);
  });

  it("uses an extended legal date, and an extension can bring a past period back", () => {
    const overrides = new Map([["t3b|2026-11", "2026-12-27"]]);
    const p = planComplianceTasks(base({ overrides }));
    expect(p.rows[0]).toMatchObject({ compliance_period: "2026-11", legal_due_date: "2026-12-27", target_date: "2026-12-24" });
    expect(p.rows[0].description).toContain("(extended)");
    // On 21 Dec the normal Nov date has passed, but the extended one hasn't.
    expect(planComplianceTasks(base({ overrides, today: "2026-12-21" })).rows.map((r) => r.compliance_period)).toEqual(["2026-11", "2026-12"]);
  });

  it("yearly filings only appear in the 40 days before", () => {
    const links = [link({ compliance_type_id: "titr", starts_on: "2026-01-01" })];
    expect(planComplianceTasks(base({ links, today: "2026-06-20" })).rows).toEqual([]);
    const p = planComplianceTasks(base({ links, today: "2026-06-25" }));
    expect(p.rows.map((r) => [r.title, r.legal_due_date, r.target_date, r.priority])).toEqual([["ITR – individual / salaried · FY 25-26", "2026-07-31", "2026-07-21", "high"]]);
    expect(p.rows[0].description).toBe("Legal due date: 31 Jul 2026. Period: FY 25-26. Ask for Form 16.");
  });

  it("catch-up: a start date in the past makes tasks for periods already due (overdue at once)", () => {
    const p = planComplianceTasks(base({ links: [link({ starts_on: "2026-10-01" })] }));
    expect(p.rows.map((r) => [r.compliance_period, r.legal_due_date, r.target_date])).toEqual([
      ["2026-09", "2026-10-20", "2026-10-20"],
      ["2026-10", "2026-11-20", "2026-11-20"],
      ["2026-11", "2026-12-20", "2026-12-17"],
      ["2026-12", "2027-01-20", "2027-01-16"],
    ]);
    expect(p.rows[0].description).toBe("Legal due date: 20 Oct 2026. Catch-up: the legal date had already passed when this task was made. Period: Sep 2026.");
    expect(p.rows[2].description).not.toContain("Catch-up");
  });

  it("catch-up goes back at most a year", () => {
    const p = planComplianceTasks(base({ links: [link({ starts_on: "2024-01-01" })] }));
    expect(p.rows[0].legal_due_date >= "2025-12-12").toBe(true);
    expect(p.rows[0].compliance_period).toBe("2025-11");
  });

  it("ignores a filing from another account", () => {
    expect(planComplianceTasks(base({ links: [link({ account_id: "other" })] })).rows).toEqual([]);
  });
});

describe("isMissingSchema", () => {
  it("spots a database without migration 106", () => {
    expect(isMissingSchema({ code: "42P01", message: 'relation "compliance_types" does not exist' })).toBe(true);
    expect(isMissingSchema({ code: "PGRST205", message: "Could not find the table in the schema cache" })).toBe(true);
    expect(isMissingSchema({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingSchema(null)).toBe(false);
  });
});

describe("planComplianceTasks: several GSTINs (migration 109)", () => {
  it("one task per GSTIN, named after the business, and existing ones are per GSTIN", () => {
    const links = [link(), link({ gstin: "36ABCDE1234F2Z4", business_name: "Sai Foods" }), link({ gstin: "36ABCDE1234F3Z3" })];
    const p = planComplianceTasks(base({ links, existing: new Set(["ravi|t3b|2026-11|36ABCDE1234F2Z4"]) }));
    expect(p.rows.map((r) => [r.title, r.compliance_gstin ?? ""])).toEqual([
      ["GSTR-3B (monthly) · Nov 2026", ""],
      ["GSTR-3B (monthly) · Dec 2026", ""],
      ["GSTR-3B (monthly) · Dec 2026 · Sai Foods", "36ABCDE1234F2Z4"],
      ["GSTR-3B (monthly) · Nov 2026 · 36ABCDE1234F3Z3", "36ABCDE1234F3Z3"],
      ["GSTR-3B (monthly) · Dec 2026 · 36ABCDE1234F3Z3", "36ABCDE1234F3Z3"],
    ]);
    expect(p.already).toBe(1);
    expect(p.rows[2].description).toBe("GSTIN: 36ABCDE1234F2Z4 (Sai Foods). Legal due date: 20 Jan 2027. Period: Dec 2026.");
    // The main registration's task carries no GSTIN field (works before 109 too).
    expect("compliance_gstin" in p.rows[0]).toBe(false);
  });
});
