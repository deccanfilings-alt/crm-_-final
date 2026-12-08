import { describe, expect, it } from "vitest";

import { openTaskFilters } from "./open-filters";

const ME = "00000000-0000-4000-8000-00000000000a";
const p = (q: string) => openTaskFilters(new URLSearchParams(q), ME, "2026-12-08");

describe("openTaskFilters (Tasks -> All open)", () => {
  it("no filters = everything open the person may see", () => {
    expect(p("")).toEqual({});
  });
  it("me, a person, a client, a status", () => {
    expect(p("assignee=me")).toEqual({ assignee: ME });
    expect(p(`assignee=${ME}&contact=${ME}&status=review`)).toEqual({ assignee: ME, contact: ME, status: "review" });
  });
  it("due ranges by IST day", () => {
    expect(p("due=overdue")).toEqual({ before: "2026-12-08" });
    expect(p("due=today")).toEqual({ from: "2026-12-08", to: "2026-12-08" });
    expect(p("due=week")).toEqual({ from: "2026-12-08", to: "2026-12-14" });
    expect(p("due=later")).toEqual({ from: "2026-12-15" });
  });
  it("refuses bad values", () => {
    for (const q of ["assignee=bob", "contact=1", "status=completed", "due=soon"]) expect(p(q)).toHaveProperty("error");
  });
});
