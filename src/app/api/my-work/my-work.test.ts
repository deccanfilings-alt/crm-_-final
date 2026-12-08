import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  missing: new Set<string>(),
}));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const run = () =>
    db.missing.has(table)
      ? { data: null, error: { code: "42P01", message: "missing" } }
      : { data: (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null };
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: (c: string, _op: string, v: string) => {
      const list = v.replace(/[()"]/g, "").split(",");
      filters.push((r) => !list.includes(String(r[c])));
      return b;
    },
    lte: (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), b),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    order: () => b,
    limit: () => b,
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

const ME = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/dates", () => ({ todayIST: () => "2026-12-08" }));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async () => ({ userId: ME, accountId: "acc-1", role: "agent", supabase: { from: (t: string) => query(t) } }),
  toErrorResponse: (e: { status?: number }) => new Response("err", { status: e.status ?? 500 }),
}));

import { GET } from "./route";

const recent = new Date(Date.now() - 864e5).toISOString();
const old = new Date(Date.now() - 10 * 864e5).toISOString();

beforeEach(() => {
  db.missing = new Set();
  db.tables = {
    action_items: [
      { id: "t1", account_id: "acc-1", assignee_id: ME, status: "todo", priority: "normal", target_date: "2026-12-01" },
      { id: "t2", account_id: "acc-1", assignee_id: ME, status: "in_progress", priority: "high", target_date: "2026-12-08" },
      { id: "t3", account_id: "acc-1", assignee_id: ME, status: "completed", priority: "high", target_date: "2026-12-08" },
      { id: "t4", account_id: "acc-1", assignee_id: ME, status: "todo", priority: "high", target_date: "2026-12-09" },
      { id: "t5", account_id: "acc-1", assignee_id: OTHER, status: "todo", priority: "high", target_date: "2026-12-08" },
    ],
    jobs: [
      { id: "j1", account_id: "acc-1", assignee_id: ME, stage: "in_progress", due_date: "2026-12-20", created_at: "2026-12-01" },
      { id: "j2", account_id: "acc-1", assignee_id: ME, stage: "closed", due_date: "2026-12-02", created_at: "2026-12-01" },
      { id: "j3", account_id: "acc-1", assignee_id: ME, stage: "new", due_date: "2026-12-05", created_at: "2026-12-01" },
      { id: "j4", account_id: "acc-1", assignee_id: OTHER, stage: "new", due_date: "2026-12-05", created_at: "2026-12-01" },
    ],
    conversations: [
      { id: "c1", account_id: "acc-1", assigned_agent_id: ME, status: "open", last_customer_message_at: "2026-12-08T10:00:00Z", last_agent_message_at: "2026-12-08T09:00:00Z" },
      { id: "c2", account_id: "acc-1", assigned_agent_id: ME, status: "open", last_customer_message_at: "2026-12-08T08:00:00Z", last_agent_message_at: "2026-12-08T09:00:00Z" },
      { id: "c3", account_id: "acc-1", assigned_agent_id: ME, status: "closed", last_customer_message_at: "2026-12-08T10:00:00Z", last_agent_message_at: null },
      { id: "c4", account_id: "acc-1", assigned_agent_id: ME, status: "pending", last_customer_message_at: "2026-12-07T10:00:00Z", last_agent_message_at: null },
    ],
    contact_handler_changes: [
      { account_id: "acc-1", contact_id: "k1", new_handled_by: ME, source: "bulk", changed_at: recent },
      { account_id: "acc-1", contact_id: "k2", new_handled_by: ME, source: "manual", changed_at: recent },
      { account_id: "acc-1", contact_id: "k3", new_handled_by: ME, source: "undo", changed_at: recent },
      { account_id: "acc-1", contact_id: "k4", new_handled_by: ME, source: "manual", changed_at: old },
    ],
    contacts: [
      { id: "k1", account_id: "acc-1", name: "TEST – One", phone: "1", handled_by: ME },
      { id: "k2", account_id: "acc-1", name: "TEST – Two", phone: "2", handled_by: OTHER },
      { id: "k3", account_id: "acc-1", name: "TEST – Three", phone: "3", handled_by: ME },
      { id: "k4", account_id: "acc-1", name: "TEST – Four", phone: "4", handled_by: ME },
    ],
  };
});

describe("GET /api/my-work", () => {
  it("returns my overdue and today tasks, open jobs, waiting chats and new clients", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.today).toBe("2026-12-08");
    expect(d.tasks.overdue.map((t: Row) => t.id)).toEqual(["t1"]);
    expect(d.tasks.today.map((t: Row) => t.id)).toEqual(["t2"]);
    expect(d.jobs.map((j: Row) => j.id)).toEqual(["j3", "j1"]);
    expect(d.chats.map((c: Row) => c.id)).toEqual(["c4", "c1"]);
    // k2 moved on to someone else, k3 came back by undo, k4 is older than 7 days.
    expect(d.new_clients.map((c: Row) => c.id)).toEqual(["k1"]);
    expect(d.new_clients_total).toBe(1);
  });

  it("still works before the Handled by log exists", async () => {
    db.missing.add("contact_handler_changes");
    const d = await (await GET()).json();
    expect(d.new_clients).toEqual([]);
    expect(d.jobs).toHaveLength(2);
  });

  it("fails when a main list can't load", async () => {
    db.missing.add("jobs");
    expect((await GET()).status).toBe(500);
  });
});
