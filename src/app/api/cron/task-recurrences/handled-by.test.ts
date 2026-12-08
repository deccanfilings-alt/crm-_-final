import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/lib/bridge/fake-supabase";

let db: FakeDb;
vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => db.client }));

import { POST } from "./route";

const ACC = "acc-1";
const RAVI = "u-ravi";
const ASHA = "u-asha";

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "");
  db = createFakeDb({
    contacts: [
      { id: "c-ravi", account_id: ACC, handled_by: RAVI },
      { id: "c-new", account_id: ACC, handled_by: null },
    ],
    task_recurrences: [
      // Nobody named: goes to whoever handles the client.
      { id: "r1", account_id: ACC, title: "GSTR-3B", contact_id: "c-ravi", assignee_id: null, frequency: "monthly", day_of_month: 20, lead_days: 5, next_due_date: "2026-12-01", active: true },
      // Someone named: stays with them.
      { id: "r2", account_id: ACC, title: "TDS", contact_id: "c-ravi", assignee_id: ASHA, priority: "high", frequency: "monthly", day_of_month: 7, lead_days: 5, next_due_date: "2026-12-01", active: true },
      // Nobody named, nobody handles the client: unassigned as before.
      { id: "r3", account_id: ACC, title: "ITR", contact_id: "c-new", assignee_id: null, frequency: "yearly", day_of_month: 31, lead_days: 5, next_due_date: "2026-12-01", active: true },
    ],
    action_items: [],
    action_item_events: [],
  });
});

describe("recurring tasks and Handled by", () => {
  it("a rule with nobody named goes to whoever handles the client", async () => {
    const res = await POST(new Request("http://x/api/cron/task-recurrences", { method: "POST" }));
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(db.tables.action_items.map((t) => [t.title, t.assignee_id ?? null]));
    expect(byTitle).toEqual({ "GSTR-3B": RAVI, TDS: ASHA, ITR: null });
  });

  it("a rule's 'medium' priority becomes the task's 'normal' (the tasks table has no 'medium')", async () => {
    db.tables.task_recurrences[0].priority = "medium";
    await POST(new Request("http://x/api/cron/task-recurrences", { method: "POST" }));
    const byTitle = Object.fromEntries(db.tables.action_items.map((t) => [t.title, t.priority]));
    expect(byTitle).toEqual({ "GSTR-3B": "normal", TDS: "high", ITR: "normal" });
  });
});
