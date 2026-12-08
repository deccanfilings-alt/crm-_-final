import { describe, expect, it } from "vitest";

import { describeDueReason, needsDueReason, parseDueChange } from "./due-change";

describe("needsDueReason", () => {
  it("needs a reason to move or clear a date that was set", () => {
    expect(needsDueReason("2026-12-08", "2026-12-10")).toBe(true);
    expect(needsDueReason("2026-12-08", null)).toBe(true);
    expect(needsDueReason("2026-12-08", "")).toBe(true);
  });
  it("needs none to set the first date or keep the same one", () => {
    expect(needsDueReason(null, "2026-12-10")).toBe(false);
    expect(needsDueReason("2026-12-08", "2026-12-08")).toBe(false);
  });
});

describe("parseDueChange", () => {
  it("accepts a known reason with an optional note", () => {
    expect(parseDueChange("client_delay", "  waiting for Form 16 ")).toEqual({ reason: "client_delay", note: "waiting for Form 16" });
    expect(parseDueChange("workload", undefined)).toEqual({ reason: "workload", note: null });
  });
  it("rejects a missing or unknown reason", () => {
    expect(parseDueChange(undefined, null)).toHaveProperty("error");
    expect(parseDueChange("lazy", null)).toHaveProperty("error");
  });
  it("needs a note for Other", () => {
    expect(parseDueChange("other", " ")).toHaveProperty("error");
    expect(parseDueChange("other", "bank holiday")).toEqual({ reason: "other", note: "bank holiday" });
  });
  it("caps the note", () => {
    const r = parseDueChange("other", "x".repeat(500));
    expect("note" in r && r.note?.length).toBe(200);
  });
});

it("describes a reason for history", () => {
  expect(describeDueReason("documents_pending", "PAN copy")).toBe('Documents pending: "PAN copy"');
  expect(describeDueReason("portal_issue", null)).toBe("Portal issue");
});
