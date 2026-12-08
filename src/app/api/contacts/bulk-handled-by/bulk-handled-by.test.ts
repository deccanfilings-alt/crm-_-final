import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  role: "admin" as string,
  rpcs: [] as Array<{ fn: string; args: Row }>,
  rpcMissing: false,
}));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const run = () => ({ data: (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null });
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b),
    order: () => b,
    range: () => b,
    limit: () => b,
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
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
      if (db.rpcMissing) return { data: null, error: { code: "PGRST202", message: "no function" } };
      return { data: { batch_id: "b-1", changed: (args.p_changes as unknown[]).length }, error: null };
    },
  }),
}));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async (min: string) => {
    if (RANK[db.role] < RANK[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { userId: LEAD, accountId: "acc-1", role: db.role, supabase: { from: (t: string) => query(t) } };
  },
  toErrorResponse: (e: { status?: number }) => new Response("err", { status: e.status ?? 500 }),
}));

import { POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const LEAD = "00000000-0000-4000-8000-0000000000aa";
const RENUKA = "00000000-0000-4000-8000-00000000000a";
const RAVI = "00000000-0000-4000-8000-00000000000b";
const C = (n: number) => `cccccccc-0000-4000-8000-00000000000${n}`;
const TAG = "dddddddd-0000-4000-8000-000000000001";

beforeEach(() => {
  __resetRateLimitForTests();
  db.role = "admin";
  db.rpcs = [];
  db.rpcMissing = false;
  const recent = new Date(Date.now() - 30 * 864e5).toISOString();
  const old = new Date(Date.now() - 800 * 864e5).toISOString();
  db.tables = {
    profiles: [
      { user_id: LEAD, account_id: "acc-1", full_name: "Lead" },
      { user_id: RENUKA, account_id: "acc-1", full_name: "Renuka" },
      { user_id: RAVI, account_id: "acc-1", full_name: "Ravi" },
    ],
    contacts: [
      { id: C(1), account_id: "acc-1", name: "One", handled_by: null, source: "ads" },
      { id: C(2), account_id: "acc-1", name: "Two", handled_by: RAVI, source: "ads" },
      { id: C(3), account_id: "acc-1", name: "Three", handled_by: null, source: "referral" },
      { id: C(4), account_id: "acc-1", name: "Four", handled_by: null, source: null },
      { id: C(5), account_id: "acc-2", name: "Other firm", handled_by: null, source: "ads" },
    ],
    conversations: [
      { id: 1, account_id: "acc-1", contact_id: C(1), assigned_agent_id: RAVI, last_customer_message_at: recent },
      { id: 2, account_id: "acc-1", contact_id: C(3), assigned_agent_id: RENUKA, last_customer_message_at: old },
    ],
    jobs: [{ id: 1, account_id: "acc-1", contact_id: C(4), assignee_id: RENUKA, created_at: recent }],
    invoices: [],
    tags: [{ id: TAG, account_id: "acc-1" }],
    contact_tags: [{ id: 1, contact_id: C(3), tag_id: TAG }],
  };
});

const post = (body: Row) =>
  POST(new Request("http://x/api/contacts/bulk-handled-by", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("bulk Set Handled by", () => {
  it("Team Leaders and up only", async () => {
    db.role = "agent";
    expect((await post({ mode: "set", handler_id: RENUKA })).status).toBe(403);
  });

  it("previews the count and never touches clients with a handler (default)", async () => {
    const res = await post({ filters: { handled: "any" }, mode: "set", handler_id: RENUKA });
    const p = await res.json();
    expect(p.matching).toBe(4); // other firm excluded
    expect(p.will_change).toBe(3);
    expect(p.skipped.has_handler).toBe(1);
    expect(db.rpcs).toEqual([]);
  });

  it("filters by source, tag and last activity", async () => {
    expect((await (await post({ filters: { source: "ads" }, mode: "set", handler_id: RENUKA })).json()).will_change).toBe(1);
    expect((await (await post({ filters: { tag_id: TAG }, mode: "set", handler_id: RENUKA })).json()).sample.map((s: Row) => s.name)).toEqual(["Three"]);
    const active = await (await post({ filters: { active_within_months: 12 }, mode: "set", handler_id: RENUKA })).json();
    expect(active.sample.map((s: Row) => s.name).sort()).toEqual(["Four", "One"]);
  });

  it("suggests from the latest job or chat and shows the split per person", async () => {
    const p = await (await post({ filters: { handled: "empty" }, mode: "suggested" })).json();
    expect(p.by_person).toEqual([
      { user_id: RENUKA, count: 2, name: "Renuka" },
      { user_id: RAVI, count: 1, name: "Ravi" },
    ]);
    expect(p.sample.find((s: Row) => s.name === "One")).toMatchObject({ to: "Ravi", why: "chat" });
  });

  it("applies one batch only when the confirmed count still matches", async () => {
    const stale = await post({ mode: "set", handler_id: RENUKA, apply: true, expected: 99 });
    expect(stale.status).toBe(409);
    expect(db.rpcs).toEqual([]);

    const ok = await post({ mode: "set", handler_id: RENUKA, apply: true, expected: 3 });
    expect(await ok.json()).toEqual({ batch_id: "b-1", changed: 3 });
    expect(db.rpcs[0].fn).toBe("apply_contact_handler_batch");
    expect(db.rpcs[0].args).toMatchObject({ p_account: "acc-1", p_actor: LEAD, p_source: "bulk", p_label: "Set Handled by = Renuka for 3 clients" });
    expect(db.rpcs[0].args.p_changes).toContainEqual({ contact_id: C(1), from: null, to: RENUKA });
  });

  it("replace existing must be asked for", async () => {
    const p = await (await post({ filters: { handled: "set" }, mode: "set", handler_id: RENUKA, replace_existing: true })).json();
    expect(p.sample).toEqual([{ id: C(2), name: "Two", from: "Ravi", to: "Renuka", why: null }]);
  });

  it("only ticked clients when ids are sent, and only from this firm", async () => {
    const p = await (await post({ ids: [C(3), C(5)], mode: "set", handler_id: RENUKA })).json();
    expect(p.sample.map((s: Row) => s.name)).toEqual(["Three"]);
  });

  it("refuses a handler from outside the team", async () => {
    expect((await post({ mode: "set", handler_id: "00000000-0000-4000-8000-0000000000ff" })).status).toBe(400);
  });

  it("says when migration 093 isn't in yet", async () => {
    db.rpcMissing = true;
    expect((await post({ mode: "set", handler_id: RENUKA, apply: true, expected: 3 })).status).toBe(503);
  });
});
