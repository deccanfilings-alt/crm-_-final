import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: "select" | "insert" | "update"; filters: Array<[string, string, unknown]>; payload?: unknown };

const state = vi.hoisted(() => ({
  role: "agent" as "agent" | "viewer",
  calls: [] as Call[],
  respond: (_c: Call): { data: unknown; error: unknown } => ({ data: null, error: null }),
}));

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const b: Record<string, unknown> = {};
  const chain = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
    fn(...a);
    return b;
  };
  const finish = () => {
    state.calls.push(call);
    return Promise.resolve(state.respond(call));
  };
  Object.assign(b, {
    select: chain(() => undefined),
    insert: chain((p) => { call.op = "insert"; call.payload = p; }),
    update: chain((p) => { call.op = "update"; call.payload = p; }),
    eq: chain((c, v) => call.filters.push(["eq", c as string, v])),
    in: chain((c, v) => call.filters.push(["in", c as string, v])),
    is: chain((c, v) => call.filters.push(["is", c as string, v])),
    maybeSingle: finish,
    single: finish,
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => finish().then(res, rej),
  });
  return b;
}
const fake = { from: (t: string) => builder(t) };

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireRole: async () => {
      if (state.role === "viewer") throw Object.assign(new Error("Forbidden"), { status: 403 });
      return { userId: "user-me", accountId: "acc-1", role: state.role, supabase: fake };
    },
    toErrorResponse: (err: { status?: number; message?: string }) =>
      NextResponse.json({ error: err.message }, { status: err.status ?? 500 }),
  };
});
vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => fake }));
vi.mock("@/lib/contacts/handled-by", () => ({
  getHandledBy: async () => null,
  claimClientIfUnhandled: async () => undefined,
}));
vi.mock("@/lib/jobs/follow-up", () => ({ actorName: async () => "Me", notifyJobsAssigned: async () => undefined }));

import { POST } from "./[id]/start-work/route";

const QID = "11111111-1111-4111-8111-111111111111";
const call = () => POST(new Request("http://x", { method: "POST" }), { params: Promise.resolve({ id: QID }) });

const quote = (over: Record<string, unknown> = {}) => ({
  id: QID,
  account_id: "acc-1",
  quote_number: "QT-1001",
  status: "final",
  deleted_at: null,
  contact_id: "c1",
  converted_invoice_id: null,
  items: [
    { id: "i1", title: "GST Registration", service_name: null, position: 0, line_total: 1180, taxable_amount: 1000, linked_task_ids: ["t1"] },
    { id: "i2", title: "Trademark", service_name: null, position: 1, line_total: 5900, taxable_amount: 5000, linked_task_ids: [] },
  ],
  ...over,
});

let inserted = 0;
beforeEach(() => {
  state.role = "agent";
  state.calls = [];
  inserted = 0;
  state.respond = (c) => {
    if (c.table === "quotations") return { data: quote(), error: null };
    if (c.table === "jobs" && c.op === "select") return { data: [], error: null };
    if (c.table === "jobs" && c.op === "insert") {
      inserted++;
      return { data: { id: `job-${inserted}`, stage: "new", ...(c.payload as object) }, error: null };
    }
    return { data: null, error: null };
  };
});

describe("POST /api/quotations/:id/start-work", () => {
  it("makes one not-paid job per line, linked to the quotation", async () => {
    const res = await call();
    expect(res.status).toBe(201);
    const jobs = state.calls.filter((c) => c.table === "jobs" && c.op === "insert").map((c) => c.payload);
    expect(jobs).toEqual([
      expect.objectContaining({ service_name: "GST Registration", amount: 1180, payment_status: "unpaid", quotation_id: QID, website_order_id: "OFF-QT-1001", contact_id: "c1" }),
      expect.objectContaining({ service_name: "Trademark", website_order_id: "OFF-QT-1001-2" }),
    ]);
    const link = state.calls.find((c) => c.table === "action_items" && c.op === "update")!;
    expect(link.payload).toEqual({ job_id: "job-1" });
    expect(link.filters).toEqual(expect.arrayContaining([["in", "id", ["t1"]], ["is", "job_id", null]]));
    expect(state.calls.some((c) => c.table === "job_events" && c.op === "insert")).toBe(true);
  });

  it("links the invoice when the quotation is already invoiced", async () => {
    state.respond = ((prev) => (c: Call) =>
      c.table === "quotations" ? { data: quote({ status: "invoiced", converted_invoice_id: "inv-1" }), error: null } : prev(c))(state.respond);
    await call();
    expect(state.calls.find((c) => c.table === "jobs" && c.op === "insert")!.payload).toMatchObject({ invoice_id: "inv-1" });
  });

  it("skips services that already have a job, and refuses when all do", async () => {
    state.respond = ((prev) => (c: Call) =>
      c.table === "jobs" && c.op === "select" ? { data: [{ service_name: "GST Registration" }], error: null } : prev(c))(state.respond);
    const res = await call();
    expect((await res.json()).skipped).toBe(1);
    expect(state.calls.filter((c) => c.table === "jobs" && c.op === "insert")).toHaveLength(1);

    state.calls = [];
    state.respond = ((prev) => (c: Call) =>
      c.table === "jobs" && c.op === "select" ? { data: [{ service_name: "GST Registration" }, { service_name: "trademark" }], error: null } : prev(c))(state.respond);
    expect((await call()).status).toBe(409);
  });

  it("says to run migration 101 before it exists", async () => {
    state.respond = ((prev) => (c: Call) =>
      c.table === "jobs" && c.op === "select" ? { data: null, error: { code: "42703", message: "no quotation_id" } } : prev(c))(state.respond);
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("101");
  });

  it("refuses cancelled quotations and viewers", async () => {
    state.respond = ((prev) => (c: Call) =>
      c.table === "quotations" ? { data: quote({ status: "cancelled" }), error: null } : prev(c))(state.respond);
    expect((await call()).status).toBe(409);
    state.role = "viewer";
    expect((await call()).status).toBe(403);
  });
});
