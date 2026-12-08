import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createFakeDb } from "@/lib/bridge/fake-supabase";
import { finishJobTasks, notifyJobsAssigned } from "./follow-up";

const ACC = "acc-1";

function setup() {
  const db = createFakeDb({
    action_items: [
      { id: "t1", account_id: ACC, job_id: "j1", status: "todo" },
      { id: "t2", account_id: ACC, job_id: "j1", status: "review" },
      { id: "t3", account_id: ACC, job_id: "j1", status: "cancelled" },
      { id: "t4", account_id: ACC, job_id: "j2", status: "todo" },
      { id: "t5", account_id: "acc-2", job_id: "j1", status: "todo" },
    ],
    action_item_events: [],
    notifications: [],
  });
  return { db, client: db.client as unknown as SupabaseClient };
}

describe("finishJobTasks", () => {
  it("closing a job completes its open tasks (only this account's), with a history line each", async () => {
    const { db, client } = setup();
    const r = await finishJobTasks(client, { accountId: ACC, jobIds: ["j1"], outcome: "closed", actorId: "u1", label: "GST filing" });
    expect(r).toEqual({ count: 2, error: null });
    const by = (id: string) => db.tables.action_items.find((t) => t.id === id)!;
    expect(by("t1")).toMatchObject({ status: "completed" });
    expect(by("t1").completed_at).toBeTruthy();
    expect(by("t2").status).toBe("completed");
    expect(by("t3").status).toBe("cancelled");
    expect(by("t4").status).toBe("todo");
    expect(by("t5").status).toBe("todo");
    expect(db.tables.action_item_events.map((e) => [e.action_item_id, e.event, e.actor_id, e.to_value])).toEqual([
      ["t1", "completed_with_job", "u1", "GST filing"],
      ["t2", "completed_with_job", "u1", "GST filing"],
    ]);
  });

  it("cancelling a job cancels its open tasks with a reason", async () => {
    const { db, client } = setup();
    await finishJobTasks(client, { accountId: ACC, jobIds: ["j1", "j2"], outcome: "cancelled", actorId: null });
    expect(db.tables.action_items.filter((t) => t.status === "cancelled").map((t) => t.id).sort()).toEqual(["t1", "t2", "t3", "t4"]);
    expect(db.tables.action_items.find((t) => t.id === "t4")).toMatchObject({ cancel_reason: "The job was cancelled" });
  });

  it("does nothing for no jobs", async () => {
    const { client } = setup();
    expect(await finishJobTasks(client, { accountId: ACC, jobIds: [], outcome: "closed", actorId: null })).toEqual({ count: 0, error: null });
  });
});

describe("notifyJobsAssigned", () => {
  it("tells the new assignee, with a link to the job; not when you assign yourself", async () => {
    const { db, client } = setup();
    await notifyJobsAssigned(client, ACC, [
      { jobId: "j1", assigneeId: "u2", service: "GST filing", client: "Priya", actorId: "u1", actorName: "Asha" },
      { jobId: "j2", assigneeId: "u1", service: "ITR", actorId: "u1" },
      { jobId: "j3", assigneeId: "u3", service: "TDS", actorId: null },
    ]);
    expect(db.tables.notifications).toHaveLength(2);
    expect(db.tables.notifications[0]).toMatchObject({
      user_id: "u2",
      type: "job_assigned",
      title: "New job: GST filing",
      body: "Client: Priya • Assigned by Asha",
      link: "/jobs?job=j1",
      read: false,
    });
    expect(db.tables.notifications[1].body).toMatch(/automatically/);
  });
});
