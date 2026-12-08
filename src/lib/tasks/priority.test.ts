import { describe, expect, it } from "vitest";
import { toRulePriority, toTaskPriority } from "./priority";

describe("priority names", () => {
  it("a task's 'normal' is a rule's 'medium', and back", () => {
    expect(toRulePriority("normal")).toBe("medium");
    expect(toRulePriority("medium")).toBe("medium");
    expect(toTaskPriority("medium")).toBe("normal");
    expect(toTaskPriority("normal")).toBe("normal");
  });
  it("keeps the shared names and defaults the rest", () => {
    for (const p of ["low", "high", "urgent"]) {
      expect(toRulePriority(p)).toBe(p);
      expect(toTaskPriority(p)).toBe(p);
    }
    expect(toRulePriority(undefined)).toBe("medium");
    expect(toTaskPriority(null)).toBe("normal");
    expect(toTaskPriority("critical")).toBe("normal");
  });
});
