import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  role: "admin" as string,
  tables: {} as Record<string, Row[]>,
  selects: [] as string[],
  missingColumn: null as null | string,
  ors: [] as string[],
}));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let cols = "";
  const run = () => {
    if (table === "action_items") db.selects.push(cols);
    if (db.missingColumn && table === "action_items" && cols.includes(db.missingColumn)) {
      return { data: null, error: { code: "42703", message: `column ${db.missingColumn} does not exist` } };
    }
    return { data: (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null };
  };
  const b: Record<string, unknown> = {
    select: (c: string) => ((cols = c), b),
    eq: (c: string, v: unknown) => (filters.push((r) => !(c in r) || r[c] === v), b),
    gte: () => b,
    lt: () => b,
    or: (s: string) => (db.ors.push(s), b),
    order: () => b,
    range: () => b,
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };
vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/dates", async (orig) => ({ ...(await orig<typeof import("@/lib/dates")>()), todayIST: () => "2026-12-11" }));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async (min: string) => {
    if (RANK[db.role] < RANK[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { userId: "me", accountId: "acc-1", role: db.role, supabase: {} };
  },
  toErrorResponse: (e: { status?: number }) => new Response("err", { status: e.status ?? 500 }),
}));

import { GET } from "./route";

const call = (qs = "?month=2026-12") => GET(new Request(`http://x/api/reports/monthly/tasks${qs}`));

beforeEach(() => {
  db.role = "admin";
  db.selects = [];
  db.ors = [];
  db.missingColumn = null;
  db.tables = {
    action_items: [
      {
        id: "t1", title: "File GSTR-3B", status: "completed", priority: "high", target_date: "2026-12-10",
        completed_at: "2026-12-12T06:00:00Z", assignee_id: "me", audited_at: "2026-12-12T07:00:00Z", time_spent_minutes: 45,
        contact: { name: "Acme" }, job: { service_name: "GST" }, assignee: { full_name: "Asha" },
      },
      {
        id: "t2", title: "Collect PAN", status: "todo", priority: "medium", target_date: "2026-11-20",
        completed_at: null, assignee_id: "other", contact: null, job: null, assignee: { full_name: "Ravi" },
      },
    ],
    action_item_events: [
      { action_item_id: "t1", event: "due_changed" },
      { action_item_id: "t1", event: "due_changed" },
    ],
  };
});

describe("GET /api/reports/monthly/tasks", () => {
  it("lists the month's tasks with results, moves and a client view", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows.map((r: Row) => [r.id, r.outcome, r.client, r.moves])).toEqual([
      ["t1", "late", "Acme", 2],
      ["t2", "carried", null, 0],
    ]);
    expect(body.rows[0]).toMatchObject({ time_spent_minutes: 45, audited: true, service: "GST", person: "Asha", days_late: 2 });
    expect(body.clients.map((c: Row) => c.client)).toEqual(["Acme", "No client"]);
    // Carried-in open tasks are asked for too.
    expect(db.ors[0]).toContain("and(target_date.lt.2026-12-01,status.in.(todo,in_progress,review))");
  });

  it("Team Members only get their own tasks", async () => {
    db.role = "agent";
    const body = await (await call()).json();
    expect(body.team).toBe(false);
    expect(body.rows.map((r: Row) => r.id)).toEqual(["t1"]);
  });

  it("works before migrations 099 / 100", async () => {
    db.missingColumn = "time_spent_minutes";
    const res = await call();
    expect(res.status).toBe(200);
    expect(db.selects).toHaveLength(2);
    expect(db.selects[1]).toContain("audited_at");
    expect(db.selects[1]).not.toContain("time_spent_minutes");
  });

  it("downloads tasks or clients as CSV and rejects bad months", async () => {
    const tasks = await call("?month=2026-12&format=csv");
    expect(tasks.headers.get("Content-Disposition")).toContain("monthly-tasks-2026-12.csv");
    expect(await tasks.text()).toContain("Done late");
    const clients = await call("?month=2026-12&format=csv&view=clients");
    expect((await clients.text()).split("\n")[1]).toMatch(/^Acme,1,1,1,0,0,0,45 min,45,0,Asha,GST$/);
    expect((await call("?month=12-2026")).status).toBe(400);
  });
});
