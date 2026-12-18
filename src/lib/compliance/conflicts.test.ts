import { describe, expect, it } from "vitest";
import { describeConflict, earliestStart, findConflict } from "./conflicts";

describe("findConflict", () => {
  it("monthly and QRMP versions of a return clash", () => {
    expect(findConflict(["GSTR1_M", "GSTR1_Q"])).toEqual(["GSTR1_M", "GSTR1_Q"]);
    expect(findConflict(["GSTR3B_Q22", "GSTR3B_Q24"])).toEqual(["GSTR3B_Q22", "GSTR3B_Q24"]);
    expect(findConflict(["GSTR3B_M", "PMT06"])).toEqual(["GSTR3B_M", "PMT06"]);
  });
  it("a normal monthly or QRMP set is fine", () => {
    expect(findConflict(["GSTR1_M", "GSTR3B_M", "TDS_PAY"])).toBeNull();
    expect(findConflict(["GSTR1_Q", "GSTR3B_Q22", "PMT06", "GSTR9"])).toBeNull();
    expect(findConflict([])).toBeNull();
  });
  it("names the pair", () => {
    expect(describeConflict(["GSTR1_M", "GSTR1_Q"], new Map([["GSTR1_M", "GSTR-1 (monthly)"]]))).toBe("GSTR-1 (monthly) and GSTR1_Q");
  });
});

describe("earliestStart", () => {
  it("is a year (366 days) back", () => {
    expect(earliestStart("2026-12-18")).toBe("2025-12-17");
    expect(earliestStart("2028-03-01")).toBe("2027-03-01");
  });
  it("ITC-04: half-yearly or yearly, not both", () => {
    expect(findConflict(["ITC04_H", "ITC04_Y"])).toEqual(["ITC04_H", "ITC04_Y"]);
    expect(findConflict(["ITC04_H", "GSTR1_M", "GSTR3B_M"])).toBeNull();
  });
});
