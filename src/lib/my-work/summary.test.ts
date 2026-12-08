import { describe, expect, it } from "vitest";

import { chatNeedsReply, sortJobs, splitTasks } from "./summary";

describe("chatNeedsReply", () => {
  const base = { id: "c", status: "open", last_customer_message_at: "2026-12-08T10:00:00Z", last_agent_message_at: null };
  it("waits when the client wrote and nobody replied", () => expect(chatNeedsReply(base)).toBe(true));
  it("waits when the client wrote after the last reply", () =>
    expect(chatNeedsReply({ ...base, last_agent_message_at: "2026-12-08T09:00:00Z" })).toBe(true));
  it("doesn't wait when we replied last", () =>
    expect(chatNeedsReply({ ...base, last_agent_message_at: "2026-12-08T11:00:00Z" })).toBe(false));
  it("ignores closed chats and chats the client never wrote in", () => {
    expect(chatNeedsReply({ ...base, status: "closed" })).toBe(false);
    expect(chatNeedsReply({ ...base, last_customer_message_at: null })).toBe(false);
  });
  it("counts pending chats", () => expect(chatNeedsReply({ ...base, status: "pending" })).toBe(true));
});

describe("splitTasks", () => {
  it("splits overdue from today and orders by date, priority, time", () => {
    const rows = [
      { id: "a", target_date: "2026-12-08", priority: "low" },
      { id: "b", target_date: "2026-12-08", priority: "urgent", due_at: "2026-12-08T12:00:00Z" },
      { id: "c", target_date: "2026-12-08", priority: "urgent", due_at: "2026-12-08T08:00:00Z" },
      { id: "d", target_date: "2026-12-01", priority: "normal" },
      { id: "e", target_date: "2026-11-20", priority: "low" },
      { id: "f", target_date: "2026-12-09", priority: "urgent" },
    ];
    const r = splitTasks(rows, "2026-12-08");
    expect(r.overdue.map((t) => t.id)).toEqual(["e", "d"]);
    expect(r.today.map((t) => t.id)).toEqual(["c", "b", "a"]);
  });
});

describe("sortJobs", () => {
  it("puts dated jobs first by due date, then undated oldest first", () => {
    const rows = [
      { id: "x", due_date: null, created_at: "2026-12-05" },
      { id: "y", due_date: "2026-12-10", created_at: "2026-12-01" },
      { id: "z", due_date: null, created_at: "2026-11-01" },
      { id: "w", due_date: "2026-12-02", created_at: "2026-12-01" },
    ];
    expect(sortJobs(rows).map((j) => j.id)).toEqual(["w", "y", "z", "x"]);
  });
});
