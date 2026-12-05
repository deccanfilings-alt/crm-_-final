import { describe, expect, it } from "vitest";

import { jobTotals, personDays, personDaysCsv, siteName, siteTotals, siteTotalsCsv, type ReportRow } from "./report";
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

describe("siteTotals", () => {
  it("names known portals and leaves other domains as they are", () => {
    expect(siteName("services.gst.gov.in")).toBe("GST portal");
    expect(siteName("payment.gst.gov.in")).toBe("GST portal");
    expect(siteName("eportal.incometax.gov.in")).toBe("Income Tax portal");
    expect(siteName("www.example.com")).toBe("example.com");
    expect(siteName("notgst.gov.in")).toBe("notgst.gov.in");
  });

  it("adds up time per person per site, leaving out breaks", () => {
    const t = siteTotals([
      row({ active_seconds: 600, clicks: 20 }),
      row({ domain: "payment.gst.gov.in", active_seconds: 300, idle_seconds: 60, clicks: 5 }),
      row({ domain: "eportal.incometax.gov.in", active_seconds: 1200 }),
      row({ category: "external", active_seconds: 100 }),
      row({ category: "break", domain: "break", active_seconds: 900 }),
      row({ user_id: "u2", active_seconds: 50 }),
    ]);
    const u1 = t.filter((x) => x.user_id === "u1");
    expect(u1.map((x) => [x.site, x.category, x.active])).toEqual([
      ["Income Tax portal", "portal", 1200],
      ["GST portal", "portal", 900],
      ["GST portal", "external", 100],
    ]);
    expect(u1[1]).toMatchObject({ idle: 60, clicks: 25, domains: ["payment.gst.gov.in", "services.gst.gov.in"] });
    expect(t.find((x) => x.user_id === "u2")?.active).toBe(50);
    expect(t.some((x) => x.category === "break")).toBe(false);
  });

  it("writes a CSV row per person per site", () => {
    const lines = siteTotalsCsv(siteTotals([row({ active_seconds: 90, clicks: 3 })]), { u1: "Ravi" }).split("\n");
    expect(lines[0]).toBe("person,site,category,active_min,idle_min,clicks,domains");
    expect(lines[1]).toBe("Ravi,GST portal,portal,1.5,0.0,3,services.gst.gov.in");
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
