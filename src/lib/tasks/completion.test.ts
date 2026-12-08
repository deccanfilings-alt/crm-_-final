import { describe, expect, it } from "vitest";
import { decideCompletion } from "./completion";

const task = (o: Partial<{ agent_id: string; assignee_id: string; requires_review: boolean }> = {}) => ({
  agent_id: "creator",
  assignee_id: "worker",
  requires_review: false,
  ...o,
});

describe("decideCompletion", () => {
  it("refuses someone who is not creator, assignee or Team Leader", () => {
    expect(decideCompletion(task(), "stranger", "agent")).toBe("forbidden");
    expect(decideCompletion(task(), "stranger", "viewer")).toBe("forbidden");
  });
  it("lets Team Leaders and owners complete any task", () => {
    expect(decideCompletion(task({ requires_review: true }), "tl", "admin")).toBe("complete");
    expect(decideCompletion(task({ requires_review: true }), "boss", "owner")).toBe("complete");
  });
  it("sends a needs-review task to review when its assignee completes it", () => {
    expect(decideCompletion(task({ requires_review: true }), "worker", "agent")).toBe("review");
  });
  it("lets the creator complete a needs-review task", () => {
    expect(decideCompletion(task({ requires_review: true }), "creator", "agent")).toBe("complete");
  });
  it("lets the assignee complete a normal task", () => {
    expect(decideCompletion(task(), "worker", "agent")).toBe("complete");
  });
});
