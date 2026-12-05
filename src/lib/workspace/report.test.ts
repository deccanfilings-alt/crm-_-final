import { describe, expect, it } from "vitest";

import { jobTotals, personDays, personDaysCsv, type ReportRow } from "./report";
import { normalizePairingCode, newPairingCode, newDeviceToken } from "./tokens";

const row = (over: Partial<ReportRow>): ReportRow => ({
  user_id: "u1",
  job_id: null,
  domain: "services.gst.gov.in",
  category: "portal",
  started_at: "2026-12-04T05:00:00Z",
  active_seconds: 60,
  idle_seconds: 0,
  ...over,
});

describe("personDays", () => {
  it("adds up each person's India day by category", () => {
    const days = personDays([
      row({}),
      row({ category: "non_work", domain: "youtube.com", active_seconds: 30 }),
      row({ category: "break", domain: "break", active_seconds: 600 }),
      row({ idle_seconds: 120, active_seconds: 0 }),
      // 20:00 UTC on the 4th is the 5th in India.
      row({ started_at: "2026-12-04T20:00:00Z" }),
      row({ user_id: "u2" }),
    ]);
    const d = days.find((x) => x.user_id === "u1" && x.day === "2026-12-04")!;
    expect(d).toMatchObject({ portal: 60, non_work: 30, break: 600, idle: 120, active: 90 });
    expect(days.find((x) => x.user_id === "u1" && x.day === "2026-12-05")?.portal).toBe(60);
    expect(days).toHaveLength(3);
  });
});

describe("jobTotals", () => {
  it("totals per job and per portal domain, ignoring breaks and no-job rows", () => {
    const t = jobTotals([
      row({ job_id: "j1", active_seconds: 100 }),
      row({ job_id: "j1", domain: "eportal.incometax.gov.in", active_seconds: 300 }),
      row({ job_id: "j1", category: "work", domain: "docs.google.com", active_seconds: 50 }),
      row({ job_id: "j2", active_seconds: 10 }),
      row({ job_id: null, active_seconds: 999 }),
    ]);
    expect(t[0]).toEqual({
      job_id: "j1",
      active: 450,
      portal: 400,
      domains: [
        { domain: "eportal.incometax.gov.in", seconds: 300 },
        { domain: "services.gst.gov.in", seconds: 100 },
      ],
    });
    expect(t).toHaveLength(2);
  });
});

describe("personDaysCsv", () => {
  it("writes minutes and guards formula cells", () => {
    const csv = personDaysCsv(personDays([row({ active_seconds: 90 })]), { u1: "=HYPERLINK(1)" });
    expect(csv.split("\n")[1]).toBe("2026-12-04,'=HYPERLINK(1),1.5,1.5,0.0,0.0,0.0,0.0,0.0,0.0,0");
  });
  it("adds up clicks per person per day (missing = 0)", () => {
    const days = personDays([row({ clicks: 12 }), row({ clicks: 30 }), row({ clicks: null }), row({})]);
    expect(days[0].clicks).toBe(42);
    const lines = personDaysCsv(days, { u1: "Ravi" }).split("\n");
    expect(lines[0].endsWith(",clicks")).toBe(true);
    expect(lines[1].endsWith(",42")).toBe(true);
  });
});

describe("pairing codes and tokens", () => {
  it("makes codes the normaliser accepts", () => {
    for (let i = 0; i < 50; i++) {
      const c = newPairingCode();
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(normalizePairingCode(c.toLowerCase().replace("-", " "))).toBe(c);
    }
  });
  it("rejects look-alike and wrong-length codes", () => {
    expect(normalizePairingCode("ABCD-EFG0")).toBeNull();
    expect(normalizePairingCode("ABC")).toBeNull();
    expect(normalizePairingCode(42)).toBeNull();
  });
  it("makes 64-hex device tokens", () => {
    expect(newDeviceToken()).toMatch(/^dfw_[0-9a-f]{64}$/);
  });
});
