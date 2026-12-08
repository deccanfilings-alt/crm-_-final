import { describe, expect, it } from "vitest";

import { createFakeDb } from "@/lib/bridge/fake-supabase";
import { taskTools } from "./tasks";
import type { McpContext } from "../context";

const ACC = "acc-1";
const tool = taskTools.find((t) => t.name === "manage_action_items")!;

function setup(userId: string, role: McpContext["role"]) {
  const db = createFakeDb({
    action_items: [
      { id: "t-review", account_id: ACC, title: "File GST", agent_id: "creator", assignee_id: "worker", requires_review: true, status: "todo" },
      { id: "t-plain", account_id: ACC, title: "Call client", agent_id: "creator", assignee_id: "worker", requires_review: false, status: "todo" },
      { id: "t-elsewhere", account_id: "acc-2", title: "Other", agent_id: "x", assignee_id: "worker", requires_review: false, status: "todo" },
    ],
    notifications: [],
  });
  const ctx = { db: db.client, accountId: ACC, userId, role } as unknown as McpContext;
  const complete = (id: string) => tool.handler(ctx, { action: "complete", item_id: id });
  const task = (id: string) => db.tables.action_items.find((t) => t.id === id)!;
  return { db, complete, task };
}

describe("MCP manage_action_items complete: same rules as the task screen", () => {
  it("a needs-review task completed by its assignee goes to review, and the creator is told", async () => {
    const { db, complete, task } = setup("worker", "agent");
    expect(await complete("t-review")).toMatchObject({ success: true, sent_for_review: true });
    expect(task("t-review").status).toBe("review");
    expect(db.tables.notifications).toEqual([expect.objectContaining({ user_id: "creator", type: "task_review_needed" })]);
    await expect(complete("t-review")).rejects.toThrow(/already waiting for review/);
  });

  it("the creator or a Team Leader can complete a needs-review task", async () => {
    const a = setup("creator", "agent");
    expect(await a.complete("t-review")).toMatchObject({ sent_for_review: false });
    expect(a.task("t-review").status).toBe("completed");
    const b = setup("tl", "admin");
    await b.complete("t-review");
    expect(b.task("t-review").status).toBe("completed");
  });

  it("someone else's task is refused", async () => {
    const { complete, task } = setup("stranger", "agent");
    await expect(complete("t-plain")).rejects.toThrow(/Only the person who created/);
    expect(task("t-plain").status).toBe("todo");
  });

  it("another account's task is not found, and finished tasks aren't reopened", async () => {
    const { complete, task } = setup("worker", "agent");
    await expect(complete("t-elsewhere")).rejects.toThrow(/not found/);
    await complete("t-plain");
    expect(task("t-plain").status).toBe("completed");
    await expect(complete("t-plain")).rejects.toThrow(/already completed/);
  });
});
