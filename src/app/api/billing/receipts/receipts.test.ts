import { beforeEach, describe, expect, it, vi } from "vitest";

const INV = "d1111111-1111-4111-8111-111111111111";
const RC = "e1111111-1111-4111-8111-111111111111";
const state = vi.hoisted(() => ({
  role: "agent" as "owner" | "admin" | "agent" | "viewer",
  rpc: [] as Array<{ fn: string; args: unknown }>,
  rpcError: null as null | { code: string; message: string },
  listError: null as null | { code: string; message: string },
  filters: [] as string[],
}));

function receiptsTable() {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    select: () => q,
    eq: (k: string, v: unknown) => {
      state.filters.push(`${k}=${v}`);
      return q;
    },
    or: (expr: string) => {
      state.filters.push(`or=${expr}`);
      return q;
    },
    order: () => q,
    range: async () =>
      state.listError
        ? { data: null, count: null, error: state.listError }
        : { data: [{ id: RC, receipt_number: "DF-RC-1001" }], count: 1, error: null },
    maybeSingle: async () => ({ data: { id: RC, receipt_number: "DF-RC-1001", amount: 1500 }, error: null }),
  });
  return q;
}

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  const rank = { viewer: 1, agent: 2, admin: 3, owner: 4 } as const;
  return {
    requireRole: async (min: keyof typeof rank) => {
      if (rank[state.role] < rank[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
      return {
        userId: "me",
        accountId: "acc-1",
        role: state.role,
        supabase: {
          from: () => receiptsTable(),
          rpc: async (fn: string, args: unknown) => {
            state.rpc.push({ fn, args });
            return state.rpcError ? { data: null, error: state.rpcError } : { data: RC, error: null };
          },
        },
      };
    },
    toErrorResponse: (e: { status?: number; message?: string }) => NextResponse.json({ error: e.message }, { status: e.status ?? 500 }),
  };
});

import { GET, POST } from "./route";
import { POST as CANCEL } from "./[id]/cancel/route";

const make = (b: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) }));
const cancel = (b: unknown, id = RC) =>
  CANCEL(new Request("http://x", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ id }) });
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

beforeEach(() => {
  state.role = "agent";
  state.rpc = [];
  state.rpcError = null;
  state.listError = null;
  state.filters = [];
});

describe("POST /api/billing/receipts", () => {
  it("makes the receipt in one database call", async () => {
    const res = await make({ lines: [{ invoice_id: INV, amount: 1500 }], date: today, mode: "Razorpay", remark: "ID T26" });
    expect(res.status).toBe(201);
    expect((await res.json()).receipt).toMatchObject({ id: RC, receipt_number: "DF-RC-1001" });
    expect(state.rpc).toEqual([
      { fn: "billing_create_receipt", args: { p_invoice_ids: [INV], p_amounts: [1500], p_date: today, p_mode: "Razorpay", p_remark: "ID T26" } },
    ]);
  });
  it("checks input before calling the database, and blocks viewers", async () => {
    expect((await make({ lines: [], date: today, mode: "UPI" })).status).toBe(400);
    expect((await make({ lines: [{ invoice_id: INV, amount: 0 }], date: today, mode: "UPI" })).status).toBe(400);
    state.role = "viewer";
    expect((await make({ lines: [{ invoice_id: INV, amount: 1 }], date: today, mode: "UPI" })).status).toBe(403);
    expect(state.rpc).toHaveLength(0);
  });
  it("passes the database's reason through", async () => {
    state.rpcError = { code: "22023", message: "DF-TI-0001 has 1500 paid and 1500 already on receipts; record the payment first" };
    const res = await make({ lines: [{ invoice_id: INV, amount: 1 }], date: today, mode: "UPI" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/record the payment first/);
  });
  it("503 until migration 089 is applied", async () => {
    state.rpcError = { code: "PGRST202", message: "function not found" };
    expect((await make({ lines: [{ invoice_id: INV, amount: 1 }], date: today, mode: "UPI" })).status).toBe(503);
  });
});

describe("GET /api/billing/receipts", () => {
  it("lists the account's receipts with filters", async () => {
    const res = await GET(new Request("http://x/api/billing/receipts?status=cancelled&q=movers%25,("));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ total: 1, rows: [{ receipt_number: "DF-RC-1001" }] });
    expect(state.filters).toContain("account_id=acc-1");
    expect(state.filters).toContain("status=cancelled");
    // Characters that would break the filter are stripped.
    expect(state.filters.find((f) => f.startsWith("or="))).toBe(
      "or=receipt_number.ilike.%movers%,received_from->>name.ilike.%movers%,remark.ilike.%movers%",
    );
  });
  it("503 until migration 089 is applied", async () => {
    state.listError = { code: "PGRST205", message: "no table" };
    expect((await GET(new Request("http://x/api/billing/receipts"))).status).toBe(503);
  });
});

describe("POST /api/billing/receipts/:id/cancel", () => {
  it("cancels with a reason", async () => {
    expect((await cancel({ reason: "  Wrong amount " })).status).toBe(200);
    expect(state.rpc).toEqual([{ fn: "billing_cancel_receipt", args: { p_id: RC, p_reason: "Wrong amount" } }]);
  });
  it("needs a reason, a valid id and Team Member or up", async () => {
    expect((await cancel({ reason: " " })).status).toBe(400);
    expect((await cancel({ reason: "x" }, "nope")).status).toBe(400);
    state.role = "viewer";
    expect((await cancel({ reason: "x" })).status).toBe(403);
    expect(state.rpc).toHaveLength(0);
  });
});
