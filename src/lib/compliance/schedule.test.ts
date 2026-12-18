import { describe, expect, it } from "vitest";
import { DEFAULT_COMPLIANCE_TYPES, LATER_DEFAULT_CODES } from "./defaults";
import { dateOn, describeRule, nextOccurrences, occurrencesBetween, parseRule, targetDate, taskTitle, type ComplianceRule } from "./schedule";

const rule = (code: string): ComplianceRule => {
  const t = DEFAULT_COMPLIANCE_TYPES.find((x) => x.code === code);
  if (!t) throw new Error(code);
  return t.rule;
};
const dueFor = (code: string, key: string, from = "2025-01-01", to = "2028-12-31") =>
  occurrencesBetween(rule(code), from, to).find((o) => o.key === key)?.due;

describe("the office DUE DATES sheet", () => {
  it("monthly GST: November 2026 is due 11 and 20 December", () => {
    expect(dueFor("GSTR1_M", "2026-11")).toBe("2026-12-11");
    expect(dueFor("GSTR3B_M", "2026-11")).toBe("2026-12-20");
    expect(dueFor("GSTR7", "2026-11")).toBe("2026-12-10");
    expect(occurrencesBetween(rule("GSTR3B_M"), "2026-12-01", "2026-12-31")[0]).toEqual({ key: "2026-11", label: "Nov 2026", due: "2026-12-20" });
  });

  it("QRMP: the month after each financial-year quarter", () => {
    const q = occurrencesBetween(rule("GSTR1_Q"), "2026-07-01", "2027-04-30");
    expect(q.map((o) => [o.key, o.due])).toEqual([
      ["FY2026-27-Q1", "2026-07-13"],
      ["FY2026-27-Q2", "2026-10-13"],
      ["FY2026-27-Q3", "2027-01-13"],
      ["FY2026-27-Q4", "2027-04-13"],
    ]);
    expect(q[2].label).toBe("Q3 FY 26-27 (Oct–Dec 2026)");
    expect(q[3].label).toBe("Q4 FY 26-27 (Jan–Mar 2027)");
    expect(dueFor("GSTR3B_Q22", "FY2026-27-Q3")).toBe("2027-01-22");
    expect(dueFor("CMP08", "FY2026-27-Q3")).toBe("2027-01-18");
  });

  it("annual GST and ITR: FY 25-26", () => {
    expect(dueFor("GSTR9", "FY2025-26")).toBe("2026-12-31");
    expect(dueFor("GSTR9C", "FY2025-26")).toBe("2026-12-31");
    expect(dueFor("GSTR4", "FY2025-26")).toBe("2026-06-30");
    expect(dueFor("ITR_IND", "FY2025-26")).toBe("2026-07-31");
    expect(dueFor("ITR_BIZ", "FY2025-26")).toBe("2026-08-31");
    expect(dueFor("ITR_AUDIT", "FY2025-26")).toBe("2026-10-31");
    expect(dueFor("ITR_TP", "FY2025-26")).toBe("2026-11-30");
    expect(dueFor("TAX_AUDIT", "FY2025-26")).toBe("2026-09-30");
  });

  it("advance tax: four instalments in the year", () => {
    const a = occurrencesBetween(rule("ADV_TAX"), "2026-04-01", "2027-03-31");
    expect(a.map((o) => [o.key, o.due])).toEqual([
      ["FY2026-27-1", "2026-06-15"],
      ["FY2026-27-2", "2026-09-15"],
      ["FY2026-27-3", "2026-12-15"],
      ["FY2026-27-4", "2027-03-15"],
    ]);
    expect(a[2].label).toBe("FY 26-27 · 3rd instalment (75%)");
  });

  it("TDS: 7th every month, March on 30 April; returns and Form 16A by quarter", () => {
    expect(dueFor("TDS_PAY", "2026-11")).toBe("2026-12-07");
    expect(dueFor("TDS_PAY", "2027-03")).toBe("2027-04-30");
    expect(["Q1", "Q2", "Q3", "Q4"].map((q) => dueFor("TDS_RET", `FY2026-27-${q}`))).toEqual(["2026-07-31", "2026-10-31", "2027-01-31", "2027-05-31"]);
    expect(["Q1", "Q2", "Q3", "Q4"].map((q) => dueFor("FORM16A", `FY2026-27-${q}`))).toEqual(["2026-08-15", "2026-11-15", "2027-02-15", "2027-06-15"]);
  });

  it("PMT-06: 25th after months 1 and 2 of each quarter", () => {
    const pmt = DEFAULT_COMPLIANCE_TYPES.find((t) => t.code === "PMT06")!.rule;
    expect(occurrencesBetween(pmt, "2026-04-01", "2027-03-31").map((o) => [o.key, o.label, o.due])).toEqual([
      ["FY2026-27-1", "FY 26-27 · Apr", "2026-05-25"],
      ["FY2026-27-2", "FY 26-27 · May", "2026-06-25"],
      ["FY2026-27-3", "FY 26-27 · Jul", "2026-08-25"],
      ["FY2026-27-4", "FY 26-27 · Aug", "2026-09-25"],
      ["FY2026-27-5", "FY 26-27 · Oct", "2026-11-25"],
      ["FY2026-27-6", "FY 26-27 · Nov", "2026-12-25"],
      ["FY2026-27-7", "FY 26-27 · Jan", "2027-02-25"],
      ["FY2026-27-8", "FY 26-27 · Feb", "2027-03-25"],
    ]);
  });

  it("filings added 18 Dec 2026: 27EQ, ITC-04, DPT-3, MSME-1, ADT-1, ESI", () => {
    // TCS return: 15th after each quarter, Q4 on 15 May.
    expect(dueFor("TCS_RET", "FY2026-27-Q1")).toBe("2026-07-15");
    expect(dueFor("TCS_RET", "FY2026-27-Q3")).toBe("2027-01-15");
    expect(dueFor("TCS_RET", "FY2026-27-Q4")).toBe("2027-05-15");
    // ITC-04 half-yearly: 25 Oct and 25 Apr; yearly: 25 Apr after the year.
    expect(dueFor("ITC04_H", "FY2026-27-1")).toBe("2026-10-25");
    expect(dueFor("ITC04_H", "FY2026-27-2")).toBe("2027-04-25");
    expect(dueFor("ITC04_Y", "FY2026-27")).toBe("2027-04-25");
    // DPT-3 for FY 25-26: 30 June 2026.
    expect(dueFor("DPT3", "FY2025-26")).toBe("2026-06-30");
    // MSME-1: Apr-Sep by 31 Oct, Oct-Mar by 30 Apr.
    expect(dueFor("MSME1", "FY2026-27-1")).toBe("2026-10-31");
    expect(dueFor("MSME1", "FY2026-27-2")).toBe("2027-04-30");
    // ADT-1 for FY 25-26: 14 Oct 2026 (15 days after an AGM on 30 Sep).
    expect(dueFor("ADT1", "FY2025-26")).toBe("2026-10-14");
    // ESI: 15th of the next month.
    expect(dueFor("ESI_M", "2026-11")).toBe("2026-12-15");
  });

  it("every later standard filing exists, once", () => {
    const codes = DEFAULT_COMPLIANCE_TYPES.map((t) => t.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of LATER_DEFAULT_CODES) expect(codes).toContain(c);
  });

  it("PT (Telangana) and PF", () => {
    expect(dueFor("PT_M", "2026-11")).toBe("2026-12-10");
    expect(dueFor("PT_M", "2026-12")).toBe("2027-01-10");
    expect(dueFor("PT_Y", "FY2026-27")).toBe("2026-06-30");
    expect(dueFor("PF_M", "2026-11")).toBe("2026-12-15");
  });
});

describe("occurrencesBetween", () => {
  it("caps the day at the month's end", () => {
    expect(dateOn(2027, 1, 1, 31)).toBe("2027-02-28");
    expect(dateOn(2028, 1, 1, 31)).toBe("2028-02-29");
    expect(dateOn(2026, 12, 1, 5)).toBe("2027-01-05");
    const r: ComplianceRule = { kind: "monthly", day: 31, months_after: 1 };
    expect(occurrencesBetween(r, "2027-02-01", "2027-02-28")).toEqual([{ key: "2027-01", label: "Jan 2027", due: "2027-02-28" }]);
  });

  it("includes both ends and sorts soonest first", () => {
    const o = occurrencesBetween(rule("GSTR3B_M"), "2026-12-20", "2027-01-20");
    expect(o.map((x) => x.due)).toEqual(["2026-12-20", "2027-01-20"]);
  });

  it("nextOccurrences gives the next n dates", () => {
    expect(nextOccurrences(rule("GSTR9"), "2026-12-13", 2).map((o) => o.due)).toEqual(["2026-12-31", "2027-12-31"]);
  });
});

describe("targetDate", () => {
  it("is N days before the legal date", () => {
    expect(targetDate("2026-12-20", 3, "2026-12-01")).toBe("2026-12-17");
  });
  it("moves a Sunday to Saturday", () => {
    expect(targetDate("2026-12-23", 3, "2026-12-01")).toBe("2026-12-19");
  });
  it("is never before today, nor after the legal date", () => {
    expect(targetDate("2026-12-15", 10, "2026-12-13")).toBe("2026-12-13");
    expect(targetDate("2026-12-11", 3, "2026-12-13")).toBe("2026-12-11");
    expect(targetDate("2026-12-15", 0, "2026-12-01")).toBe("2026-12-15");
  });
});

describe("parseRule", () => {
  it("accepts every standard filing as it is", () => {
    for (const t of DEFAULT_COMPLIANCE_TYPES) expect(parseRule(t.rule)).toEqual(t.rule);
  });

  it("refuses bad rules", () => {
    expect(parseRule(null)).toHaveProperty("error");
    expect(parseRule({ kind: "weekly" })).toHaveProperty("error");
    expect(parseRule({ kind: "monthly", day: 0, months_after: 1 })).toHaveProperty("error");
    expect(parseRule({ kind: "monthly", day: 5, months_after: 1, by_month: { "13": { day: 1, months_after: 1 } } })).toHaveProperty("error");
    expect(parseRule({ kind: "quarterly", day: 5, months_after: 1, by_quarter: { Q5: { day: 1, months_after: 1 } } })).toHaveProperty("error");
    expect(parseRule({ kind: "yearly", dates: [] })).toHaveProperty("error");
    expect(parseRule({ kind: "yearly", dates: [{ month: 13, day: 1, years_after_fy_start: 0 }] })).toHaveProperty("error");
  });

  it("drops unknown fields", () => {
    expect(parseRule({ kind: "monthly", day: 5, months_after: 1, junk: true })).toEqual({ kind: "monthly", day: 5, months_after: 1 });
  });
});

describe("words", () => {
  it("describes rules", () => {
    expect(describeRule(rule("GSTR3B_M"))).toBe("20th of next month");
    expect(describeRule(rule("TDS_PAY"))).toBe("7th of next month (Mar: 30 Apr)");
    expect(describeRule(rule("GSTR1_Q"))).toBe("13th of the month after each quarter");
    expect(describeRule(rule("ITR_IND"))).toBe("31 Jul");
    expect(taskTitle("GSTR-3B (monthly)", { key: "2026-11", label: "Nov 2026", due: "2026-12-20" })).toBe("GSTR-3B (monthly) · Nov 2026");
  });
});
