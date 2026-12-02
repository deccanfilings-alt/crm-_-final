import { describe, expect, it } from "vitest";

import { normalizeOrderRef, taskMatchesOrderRefs } from "./order-task-match";

describe("normalizeOrderRef", () => {
  it("accepts typical ids and numbers", () => {
    expect(normalizeOrderRef("DF-2026-0012")).toBe("DF-2026-0012");
    expect(normalizeOrderRef(" ord_100 ")).toBe("ord_100");
    expect(normalizeOrderRef(12345)).toBe("12345");
  });

  it("rejects anything that isn't a short plain reference", () => {
    for (const bad of ["", "  ", "x%,title.ilike.%", "a,b", "a)b", "a b", "o".repeat(65), {}, null, NaN]) {
      expect(normalizeOrderRef(bad)).toBeNull();
    }
  });
});

describe("taskMatchesOrderRefs", () => {
  const task = (title: string, description = "") => ({ title, description });

  it("matches the 'Order ID:' line or the #ref token in the title", () => {
    expect(taskMatchesOrderRefs(task("x", "Website order\nOrder ID: ord-7"), ["ord-7"])).toBe(true);
    expect(taskMatchesOrderRefs(task("Action Required: Order #ORD-7 - GST"), ["ORD-7"])).toBe(true);
    expect(taskMatchesOrderRefs(task("Action Required: Order #ORD-7"), ["ORD-7"])).toBe(true);
  });

  it("does not match a longer reference that starts the same way", () => {
    expect(taskMatchesOrderRefs(task("Order #ORD-70", "Order ID: ord-70"), ["ORD-7", "ord-7"])).toBe(false);
  });

  it("treats regex characters in references literally", () => {
    expect(taskMatchesOrderRefs(task("Order #A.B"), ["A.B"])).toBe(true);
    expect(taskMatchesOrderRefs(task("Order #AxB"), ["A.B"])).toBe(false);
  });

  it("handles missing fields", () => {
    expect(taskMatchesOrderRefs({ title: null, description: null }, ["x"])).toBe(false);
  });
});
