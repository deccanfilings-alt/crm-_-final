import { describe, expect, it } from "vitest";

import { cronMatches, parseCron } from "./cron";

const at = (iso: string) => new Date(iso);

describe("parseCron / cronMatches", () => {
  it("*/5 fires on every fifth minute", () => {
    const s = parseCron("*/5 * * * *");
    expect(cronMatches(s, at("2026-12-02T10:00:00Z"))).toBe(true);
    expect(cronMatches(s, at("2026-12-02T10:35:00Z"))).toBe(true);
    expect(cronMatches(s, at("2026-12-02T10:36:00Z"))).toBe(false);
  });

  it("a daily time matches only that UTC minute (09:00 IST = 03:30 UTC)", () => {
    const s = parseCron("30 3 * * *");
    expect(cronMatches(s, at("2026-12-02T03:30:00Z"))).toBe(true);
    expect(cronMatches(s, at("2026-12-02T03:31:00Z"))).toBe(false);
    expect(cronMatches(s, at("2026-12-02T09:00:00Z"))).toBe(false);
  });

  it("supports lists, ranges, ranged steps and Sunday as 0 or 7", () => {
    const s = parseCron("0,30 9-17/4 * * 1-5");
    expect(cronMatches(s, at("2026-12-02T13:30:00Z"))).toBe(true); // Wed 13:30
    expect(cronMatches(s, at("2026-12-02T11:30:00Z"))).toBe(false); // 11 not in 9,13,17
    expect(cronMatches(s, at("2026-12-06T13:30:00Z"))).toBe(false); // Sunday
    const sunday = parseCron("0 0 * * 7");
    expect(cronMatches(sunday, at("2026-12-06T00:00:00Z"))).toBe(true);
  });

  it("matches day-of-month OR day-of-week when both are restricted", () => {
    const s = parseCron("0 0 1 * 1"); // the 1st, or any Monday
    expect(cronMatches(s, at("2026-12-01T00:00:00Z"))).toBe(true); // Tue 1st
    expect(cronMatches(s, at("2026-12-07T00:00:00Z"))).toBe(true); // Mon 7th
    expect(cronMatches(s, at("2026-12-08T00:00:00Z"))).toBe(false);
  });

  it("rejects malformed expressions", () => {
    for (const bad of ["* * * *", "60 * * * *", "*/0 * * * *", "a * * * *", "5-1 * * * *", "* * 0 * *"]) {
      expect(() => parseCron(bad), bad).toThrow();
    }
  });
});
