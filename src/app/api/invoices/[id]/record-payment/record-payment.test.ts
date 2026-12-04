import { beforeEach, describe, expect, it, vi } from "vitest";

const PI = "11111111-1111-4111-8111-111111111111";
type Row = Record<string, any>;

const state = vi.hoisted(() => ({
  role: "agent" as "owner" | "admin" | "agent" | "viewer",
  tables: {} as Record<string, Row[]>,
  /** Simulates another person's payment landing between our read and our write. */
  raceOnUpdate: false,
}));

// Tiny in-memory query builder: enough of supabase-js for this route.
function from(table: string) {
  const rows = (state.tables[table] ??= []);
  const filters: Array<(r: Row) => boolean> = [];
  let op: "select" | "update" | "insert" = "select";
  let patch: Row | null = null;
  let inserted: Row[] = [];
  let limitN = Infinity;
  const run = () => {
    if (op === "insert") return inserted;
    if (op === "update" && state.raceOnUpdate && table === "invoices") {
      state.raceOnUpdate = false;
      const r = rows.find((x) => x.id === PI)!;
      r.paid_amount = Number(r.paid_amount) + 1;
    }
    const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, limitN);
    if (op === "update") hit.forEach((r) => Object.assign(r, patch));
    return hit.map((r) => ({ ...r, items: [] }));
  };
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    limit: (n: number) => ((limitN = n), b),
    update: (p: Row) => ((op = "update"), (patch = p), b),
    insert: (p: Row | Row[]) => {
      op = "insert";
      inserted = (Array.isArray(p) ? p : [p]).map((r, i) => ({ id: r.id ?? `${table}-${rows.length + i + 1}`, ...r }));
      rows.push(...inserted);
      return b;
    },
    single: async () => {
      const d = run();
      return d.length === 1 ? { data: d[0], error: null } : { data: null, error: { message: "not one row" } };
    },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: any, rej: any) => Promise.resolve({ data: run(), error: null }).then(res, rej),
  };
  return b;
}

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  const rank = { viewer: 1, agent: 2, admin: 3, owner: 4 } as const;
  return {
    requireRole: async (min: keyof typeof rank) => {
      if (rank[state.role] < rank[min]) throw Object.assign(new Error("Forbidden"), { status: 403 });
      return { userId: "me", accountId: "acc-1", role: state.role, supabase: { from } };
    },
    toErrorResponse: (e: { status?: number; message?: string }) => NextResponse.json({ error: e.message }, { status: e.status ?? 500 }),
  };
});
vi.mock("@/lib/quotations/settings", () => ({ getQuotationSettings: async () => ({}) }));
vi.mock("@/lib/quotations/next-number", () => ({
  allocateDocumentNumber: async () => `DF-TI-${1000 + state.tables.invoices.length}`,
  isDuplicateNumber: () => false,
}));

import { POST } from "./route";

const pay = (body: Row, id = PI) =>
  POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

const taxInvoices = () => state.tables.invoices.filter((r) => r.invoice_type === "tax_invoice");

beforeEach(() => {
  state.role = "agent";
  state.raceOnUpdate = false;
  state.tables = {
    invoices: [
      { id: PI, account_id: "acc-1", invoice_type: "proforma", status: "sent", total_amount: 10000, paid_amount: 0, client_name: "Client" },
    ],
    invoice_items: [],
    invoice_ledger_lines: [],
  };
});

describe("POST /api/invoices/:id/record-payment", () => {
  it("viewers can't record a payment", async () => {
    state.role = "viewer";
    expect((await pay({ paid_amount: 100 })).status).toBe(403);
    expect(state.tables.invoices[0].paid_amount).toBe(0);
  });

  it("two part payments add up, and the proforma gets one tax invoice kept in step", async () => {
    const r1 = await pay({ paid_amount: 4000, payment_method: "upi", payment_reference: "UTR1" });
    expect(r1.status).toBe(200);
    expect(state.tables.invoices[0]).toMatchObject({ paid_amount: 4000, balance_amount: 6000, status: "partially_paid" });
    expect(taxInvoices()).toHaveLength(1);
    expect(taxInvoices()[0]).toMatchObject({ paid_amount: 4000, status: "partially_paid", source_invoice_id: PI });

    const r2 = await pay({ paid_amount: 6000, payment_method: "upi", payment_reference: "UTR2" });
    expect(r2.status).toBe(200);
    expect(state.tables.invoices[0]).toMatchObject({ paid_amount: 10000, balance_amount: 0, status: "paid" });
    expect(taxInvoices()).toHaveLength(1); // not a second one
    expect(taxInvoices()[0]).toMatchObject({ paid_amount: 10000, balance_amount: 0, status: "paid" });
    expect(taxInvoices()[0].payment_notes).toContain("UTR1");
    expect(taxInvoices()[0].payment_notes).toContain("UTR2");
  });

  it("refuses overpaying and a repeated UTR", async () => {
    expect((await pay({ paid_amount: 10001 })).status).toBe(400);
    await pay({ paid_amount: 1000, payment_reference: "UTR1" });
    const dup = await pay({ paid_amount: 1000, payment_reference: "UTR1" });
    expect(dup.status).toBe(409);
    expect(state.tables.invoices[0].paid_amount).toBe(1000);
  });

  it("a payment recorded by someone else meanwhile → 409, nothing lost", async () => {
    state.raceOnUpdate = true;
    const res = await pay({ paid_amount: 500 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("conflict");
    expect(state.tables.invoices[0].paid_amount).toBe(1); // the other person's payment, untouched
    expect(taxInvoices()).toHaveLength(0);
  });

  it("another account's invoice is not found", async () => {
    state.tables.invoices[0].account_id = "acc-2";
    expect((await pay({ paid_amount: 100 })).status).toBe(404);
  });

  it("rejects a bad id", async () => {
    expect((await pay({ paid_amount: 100 }, "nope")).status).toBe(400);
  });
});
