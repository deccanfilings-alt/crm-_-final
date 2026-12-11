import { describe, expect, it } from "vitest";
import { formatMinutes, parseTimeSpent, sumTimeSpent, toMinutes } from "./time-spent";

describe("formatMinutes", () => {
  it("reads naturally", () => {
    expect(formatMinutes(5)).toBe("5 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(90)).toBe("1 h 30 min");
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(null)).toBe("");
    expect(formatMinutes(undefined)).toBe("");
  });
});

describe("parseTimeSpent", () => {
  it("accepts whole minutes up to 100 hours, null to clear, nothing when not sent", () => {
    expect(parseTimeSpent(45)).toEqual({ ok: true, value: 45 });
    expect(parseTimeSpent(null)).toEqual({ ok: true, value: null });
    expect(parseTimeSpent(undefined)).toEqual({ ok: true, value: undefined });
    expect(parseTimeSpent(6000)).toEqual({ ok: true, value: 6000 });
  });
  it("refuses everything else", () => {
    for (const bad of [-1, 6001, 1.5, "30", NaN, {}]) expect(parseTimeSpent(bad).ok).toBe(false);
  });
});

describe("toMinutes", () => {
  it("adds hours and minutes", () => {
    expect(toMinutes("1", "30")).toBe(90);
    expect(toMinutes("", "45")).toBe(45);
    expect(toMinutes("1.5", "")).toBe(90);
  });
  it("empty, zero, negative or too much is null", () => {
    expect(toMinutes("", "")).toBeNull();
    expect(toMinutes("0", "0")).toBeNull();
    expect(toMinutes("-1", "0")).toBeNull();
    expect(toMinutes("101", "0")).toBeNull();
    expect(toMinutes("x", "5")).toBeNull();
  });
});

describe("sumTimeSpent", () => {
  it("adds only tasks with a time and counts them", () => {
    expect(sumTimeSpent([{ time_spent_minutes: 30 }, { time_spent_minutes: null }, {}, { time_spent_minutes: 90 }])).toEqual({ minutes: 120, withTime: 2 });
  });
});
