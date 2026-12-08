import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  role: "admin" as string,
  tables: {} as Record<string, Row[]>,
  queries: [] as Array<{ table: string; filters: string[] }>,
}));

const get = (r: Row, path: string): unknown => {
  const [head, tail] = path.split(".");
  const v = r[head];
  return tail ? (v as Row | null)?.[tail] : v;
};

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const seen: string[] = [];
  db.queries.push({ table, filters: seen });
  let window: [number, number] | null = null;
  const run = () => {
    const rows = (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    return { data: window ? rows.slice(window[0], window[1] + 1) : rows, error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (seen.push(`eq ${c}`), filters.push((r) => get(r, c) === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(get(r, c))), b),
    gte: (c: string, v: string) => (filters.push((r) => String(get(r, c) ?? "") >= v && get(r, c) != null), b),
    lt: (c: string, v: string) => (filters.push((r) => String(get(r, c) ?? "") < v), b),
    or: () => b,
    order: () => b,
    range: (a: number, z: number) => ((window = [a, z]), b),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };
vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/dates", async (orig) => ({ ...(await orig<typeof import("@/lib/dates")>()), todayIST: () => "2026-12-08" }));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async (min: string) => {
    if (RANK[db.role] < RANK[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { userId: A, accountId: "acc-1", role: db.role, supabase: { from: (t: string) => query(`user:${t}`) } };
  },
  toErrorResponse: (e: { status?: number }) => new Response("err", { status: e.status ?? 500 }),
}));

import { GET } from "./route";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const call = (qs = "") => GET(new Request(`http://x/api/reports/monthly${qs}`));

beforeEach(() => {
  db.role = "admin";
  db.queries = [];
  db.tables = {
    profiles: [
      { user_id: A, full_name: "Anu", account_id: "acc-1" },
      { user_id: B, full_name: "Ravi", account_id: "acc-1" },
      { user_id: "zz", full_name: "Elsewhere", account_id: "acc-2" },
    ],
    action_items: [
      { account_id: "acc-1", assignee_id: A, status: "completed", target_date: "2026-12-03", completed_at: "2026-12-02T05:00:00Z" },
      { account_id: "acc-1", assignee_id: B, status: "todo", target_date: "2026-12-01", completed_at: null },
    ],
    action_item_events: [
      { account_id: "acc-1", event: "due_changed", from_value: "2026-12-01", to_value: "2026-12-03", created_at: "2026-12-01T05:00:00Z", item: { assignee_id: A } },
      { account_id: "acc-1", event: "due_reason", from_value: "documents_pending", to_value: null, created_at: "2026-12-01T05:00:01Z", item: { assignee_id: A } },
    ],
    jobs: [{ account_id: "acc-1", assignee_id: B, created_at: "2026-12-01T05:00:00Z", closed_at: "2026-12-03T05:00:00Z", due_date: "2026-12-05" }],
    job_events: [],
    "user:workspace_activity": [{ account_id: "acc-1", user_id: A, category: "portal", active_seconds: 7200, started_at: "2026-12-02T05:00:00Z" }],
  };
});

describe("GET /api/reports/monthly", () => {
  it("gives Team Leaders everyone, without Workspace time", async () => {
    const d = await (await call("?month=2026-12")).json();
    expect(d.team).toBe(true);
    expect(d.workspace).toBe(false);
    expect(d.rows.map((r: Row) => r.name)).toEqual(["Anu", "Ravi"]);
    const anu = d.rows[0];
    expect(anu).toMatchObject({ tasks_done: 1, tasks_on_time: 1, date_moves: 1, active_seconds: null });
    expect(anu.reasons.documents_pending).toBe(1);
    expect(d.rows[1]).toMatchObject({ tasks_overdue: 1, jobs_closed: 1, jobs_on_time: 1 });
    expect(db.queries.some((q) => q.table === "user:workspace_activity")).toBe(false);
  });

  it("adds Workspace hours for owners", async () => {
    db.role = "owner";
    const d = await (await call("?month=2026-12")).json();
    expect(d.workspace).toBe(true);
    expect(d.rows[0]).toMatchObject({ active_seconds: 7200, portal_seconds: 7200 });
  });

  it("shows Team Members only themselves", async () => {
    db.role = "agent";
    const d = await (await call()).json();
    expect(d.month).toBe("2026-12");
    expect(d.team).toBe(false);
    expect(d.rows.map((r: Row) => r.user_id)).toEqual([A]);
    for (const t of ["action_items", "jobs"]) {
      expect(db.queries.find((q) => q.table === t)?.filters).toContain("eq assignee_id");
    }
  });

  it("downloads CSV and rejects a bad month", async () => {
    const res = await call("?month=2026-12&format=csv");
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain("monthly-report-2026-12.csv");
    expect((await res.text()).split("\r\n")[1]).toMatch(/^2026-12,Anu,/);
    expect((await call("?month=12-2026")).status).toBe(400);
  });
});
