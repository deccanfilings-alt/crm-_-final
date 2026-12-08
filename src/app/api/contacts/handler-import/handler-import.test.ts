import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  role: "admin" as string,
  rpcs: [] as Array<{ fn: string; args: Row }>,
}));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let window: [number, number] | null = null;
  const run = () => {
    const rows = (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    return { data: window ? rows.slice(window[0], window[1] + 1) : rows, error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    order: () => b,
    range: (a: number, z: number) => ((window = [a, z]), b),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };
vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (t: string) => query(t),
    rpc: async (fn: string, args: Row) => {
      db.rpcs.push({ fn, args });
      return { data: { batch_id: "b-1", changed: (args.p_changes as unknown[]).length }, error: null };
    },
  }),
}));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async (min: string) => {
    if (RANK[db.role] < RANK[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { userId: LEAD, accountId: "acc-1", role: db.role };
  },
  toErrorResponse: (e: { status?: number }) => new Response("err", { status: e.status ?? 500 }),
}));

import { POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const LEAD = "00000000-0000-4000-8000-0000000000aa";
const REN = "00000000-0000-4000-8000-00000000000a";
const RAVI = "00000000-0000-4000-8000-00000000000b";
const post = (body: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  __resetRateLimitForTests();
  db.role = "admin";
  db.rpcs = [];
  db.tables = {
    profiles: [
      { account_id: "acc-1", user_id: REN, full_name: "Renuka Sharma", email: "ren@x.in" },
      { account_id: "acc-1", user_id: RAVI, full_name: "Ravi Kumar", email: "ravi@x.in" },
      { account_id: "acc-2", user_id: "other", full_name: "Elsewhere", email: "e@x.in" },
    ],
    contacts: [
      { account_id: "acc-1", id: "c1", name: "TEST – One", phone: "919000000001", email: null, handled_by: null },
      { account_id: "acc-1", id: "c2", name: "TEST – Two", phone: "9000000002", email: null, handled_by: RAVI },
      { account_id: "acc-2", id: "cx", name: "TEST – Other account", phone: "9000000003", email: null, handled_by: null },
    ],
  };
});

const rows = [
  { client: "90000 00001", staff: "Renuka" },
  { client: "9000000002", staff: "Renuka" },
  { client: "9000000003", staff: "Renuka" },
  { client: "9000000001", staff: "Old Staff" },
];

describe("POST /api/contacts/handler-import", () => {
  it("is for Team Leaders and owners only", async () => {
    db.role = "agent";
    expect((await post({ match_by: "phone", rows })).status).toBe(403);
  });

  it("previews without changing anything, and stays inside the account", async () => {
    const res = await post({ match_by: "phone", rows });
    expect(res.status).toBe(200);
    const p = await res.json();
    expect(p).toMatchObject({ rows: 4, will_change: 1 });
    expect(p.skipped).toMatchObject({ not_found: 1, has_handler: 1, unknown_staff: 1 });
    expect(p.staff.find((s: Row) => s.text === "Renuka")).toMatchObject({ user_id: REN, how: "first name", name: "Renuka Sharma" });
    expect(p.sample).toEqual([{ id: "c1", name: "TEST – One", from: null, to: "Renuka Sharma" }]);
    expect(db.rpcs).toEqual([]);
  });

  it("applies as one undoable import batch, with staff choices and replace", async () => {
    const body = { match_by: "phone", rows, staff_map: { "Old Staff": RAVI }, replace_existing: true, file_name: "TEST – old.csv" };
    const p = await (await post(body)).json();
    // c1 is listed with Renuka and (via the choice) Ravi: a conflict, left alone.
    expect(p.skipped.conflict).toBe(2);
    expect(p.will_change).toBe(1);

    expect((await post({ ...body, apply: true, expected: 5 })).status).toBe(409);
    const res = await post({ ...body, apply: true, expected: 1 });
    expect(await res.json()).toEqual({ batch_id: "b-1", changed: 1 });
    expect(db.rpcs[0].args).toMatchObject({
      p_account: "acc-1",
      p_actor: LEAD,
      p_source: "import",
      p_label: "Import from TEST – old.csv: 1 clients",
      p_changes: [{ contact_id: "c2", from: RAVI, to: REN }],
    });
  });

  it("rejects bad input", async () => {
    expect((await post({ match_by: "pan", rows })).status).toBe(400);
    expect((await post({ match_by: "phone", rows: "x" })).status).toBe(400);
    expect((await post({ match_by: "phone", rows, staff_map: { a: "not-a-user" } })).status).toBe(400);
  });
});
