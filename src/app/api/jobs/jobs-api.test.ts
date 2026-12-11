import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------
// Fake Supabase: records every query and answers from `respond`.
// ---------------------------------------------------------------
type Call = {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  filters: Array<[string, string, unknown]>;
  payload?: unknown;
};

const state = vi.hoisted(() => ({
  role: "agent" as "owner" | "admin" | "agent" | "viewer",
  calls: [] as Call[],
  respond: (_c: Call): { data: unknown; error: unknown } => ({ data: null, error: null }),
  uploads: [] as string[],
  removed: [] as string[],
  uploadError: null as null | { message: string },
}));

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const b: Record<string, unknown> = {};
  const chain = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
    fn(...a);
    return b;
  };
  Object.assign(b, {
    select: chain(() => undefined),
    insert: chain((p) => { call.op = "insert"; call.payload = p; }),
    update: chain((p) => { call.op = "update"; call.payload = p; }),
    delete: chain(() => { call.op = "delete"; }),
    eq: chain((c, v) => call.filters.push(["eq", c as string, v])),
    neq: chain((c, v) => call.filters.push(["neq", c as string, v])),
    in: chain((c, v) => call.filters.push(["in", c as string, v])),
    is: chain((c, v) => call.filters.push(["is", c as string, v])),
    not: chain((c, o, v) => call.filters.push(["not", c as string, `${o}.${v}`])),
    lt: chain((c, v) => call.filters.push(["lt", c as string, v])),
    ilike: chain((c, v) => call.filters.push(["ilike", c as string, v])),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    maybeSingle: () => finish(),
    single: () => finish(),
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => finish().then(res, rej),
  });
  function finish() {
    state.calls.push(call);
    return Promise.resolve(state.respond(call));
  }
  return b;
}

const fakeSupabase = {
  from: (t: string) => builder(t),
  storage: {
    from: () => ({
      upload: async (path: string) => {
        if (state.uploadError) return { error: state.uploadError };
        state.uploads.push(path);
        return { error: null };
      },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
    }),
  },
};

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  const rank = { viewer: 1, agent: 2, admin: 3, owner: 4 } as const;
  return {
    requireRole: async (min: keyof typeof rank) => {
      if (rank[state.role] < rank[min]) {
        const e = new Error("Forbidden") as Error & { status: number };
        e.status = 403;
        throw e;
      }
      return { userId: "user-me", accountId: "acc-1", role: state.role, supabase: fakeSupabase };
    },
    toErrorResponse: (err: { status?: number; message?: string }) =>
      NextResponse.json({ error: err.message }, { status: err.status ?? 500 }),
  };
});

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (t: string) => builder(t),
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          state.removed.push(...paths);
          return { error: null };
        },
      }),
    },
  }),
}));

import { GET as listJobs, POST as createJob } from "./route";
import { PATCH as patchJob } from "./[id]/route";
import { POST as uploadAck } from "./[id]/acknowledgement/route";

const JOB_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const params = { params: Promise.resolve({ id: JOB_ID }) };

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID,
    stage: "filed",
    stage_reason: null,
    assignee_id: null,
    due_date: null,
    notes: null,
    ack_file_path: null,
    website_order_id: "ORD-1",
    ...overrides,
  };
}

const patch = (body: unknown) =>
  patchJob(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), params);

beforeEach(() => {
  state.role = "agent";
  state.calls = [];
  state.uploads = [];
  state.removed = [];
  state.uploadError = null;
  state.respond = (c) => {
    if (c.table === "jobs" && c.op === "select") return { data: jobRow(), error: null };
    if (c.table === "jobs" && c.op === "update") return { data: [{ ...jobRow(), ...(c.payload as object) }], error: null };
    return { data: null, error: null };
  };
});

describe("PATCH /api/jobs/:id", () => {
  it("refuses viewers", async () => {
    state.role = "viewer";
    expect((await patch({ stage: "review" })).status).toBe(403);
  });

  it("closes with one click, recording that no acknowledgement was needed (11 Dec 2026)", async () => {
    const res = await patch({ stage: "closed" });
    expect(res.status).toBe(200);
    const upd = state.calls.find((c) => c.table === "jobs" && c.op === "update")!;
    expect(upd.payload).toMatchObject({
      stage: "closed",
      ack_waived_reason: "Closed without an acknowledgement (not needed)",
      ack_waived_by: "user-me",
    });
    const ev = state.calls.find((c) => c.table === "job_events" && c.op === "insert")!;
    expect(ev.payload).toEqual([expect.objectContaining({ event_type: "stage_changed", to_stage: "closed", details: {} })]);
  });

  it("needs a reason for awaiting_client, and stores it with the event", async () => {
    expect((await patch({ stage: "awaiting_client" })).status).toBe(400);

    const res = await patch({ stage: "awaiting_client", reason: "Need PAN copy" });
    expect(res.status).toBe(200);
    const upd = state.calls.find((c) => c.table === "jobs" && c.op === "update")!;
    expect(upd.payload).toMatchObject({ stage: "awaiting_client", stage_reason: "Need PAN copy", closed_at: null });
    // Only applies if the stage hasn't changed meanwhile, and only in this account.
    expect(upd.filters).toEqual(
      expect.arrayContaining([["eq", "stage", "filed"], ["eq", "account_id", "acc-1"]]),
    );
    const ev = state.calls.find((c) => c.table === "job_events" && c.op === "insert")!;
    expect(ev.payload).toEqual([
      expect.objectContaining({
        actor_id: "user-me",
        event_type: "stage_changed",
        from_stage: "filed",
        to_stage: "awaiting_client",
        details: { reason: "Need PAN copy" },
      }),
    ]);
  });

  it("needs a reason to move or clear a set due date, and stores it with the event", async () => {
    // First date: no reason needed.
    expect((await patch({ due_date: "2026-12-10" })).status).toBe(200);

    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow({ due_date: "2026-12-10" }), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: [{ ...jobRow(), ...(c.payload as object) }], error: null };
      return { data: null, error: null };
    };
    state.calls = [];
    const refused = await patch({ due_date: "2026-12-15" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe("due_reason_required");
    expect((await patch({ due_date: null })).status).toBe(400);
    expect((await patch({ due_date: "2026-12-15", due_reason: "other" })).status).toBe(400);
    expect(state.calls.some((c) => c.op === "update")).toBe(false);

    const res = await patch({ due_date: "2026-12-15", due_reason: "portal_issue", due_note: "GST portal down" });
    expect(res.status).toBe(200);
    const ev = state.calls.find((c) => c.table === "job_events" && c.op === "insert")!;
    expect(ev.payload).toEqual([
      expect.objectContaining({
        event_type: "due_date_changed",
        details: { from: "2026-12-10", to: "2026-12-15", reason: "portal_issue", note: "GST portal down" },
      }),
    ]);
  });

  it("still keeps a reason when one is given", async () => {
    // Viewers can't.
    state.role = "viewer";
    expect((await patch({ stage: "closed", close_without_ack: "No govt filing" })).status).toBe(403);

    state.role = "agent";

    state.calls = [];
    const res = await patch({ stage: "closed", close_without_ack: "US Accounting: no government filing" });
    expect(res.status).toBe(200);
    const upd = state.calls.find((c) => c.table === "jobs" && c.op === "update")!;
    expect(upd.payload).toMatchObject({
      stage: "closed",
      ack_waived_reason: "US Accounting: no government filing",
      ack_waived_by: "user-me",
      stage_reason: null,
    });
    const ev = state.calls.find((c) => c.table === "job_events" && c.op === "insert")!;
    expect(ev.payload).toEqual([
      expect.objectContaining({
        event_type: "stage_changed",
        to_stage: "closed",
        details: { reason: "US Accounting: no government filing", without_ack: true },
      }),
    ]);
  });

  it("before 095, a Team Member hitting 094's guard is told to ask a Team Leader", async () => {
    state.role = "agent";
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow(), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: null, error: { code: "42501", message: "Only Team Leaders" } };
      return { data: null, error: null };
    };
    const res = await patch({ stage: "closed", close_without_ack: "No filing" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/095/);
  });

  it("says to run migration 094 if the columns aren't there yet", async () => {
    state.role = "owner";
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow(), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: null, error: { code: "PGRST204", message: "no column" } };
      return { data: null, error: null };
    };
    const res = await patch({ stage: "closed", close_without_ack: "No filing" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/094/);
  });

  it("re-closes a job that already has its acknowledgement", async () => {
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow({ stage: "review", ack_file_path: "a/b.pdf" }), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: [jobRow({ stage: "closed" })], error: null };
      return { data: null, error: null };
    };
    expect((await patch({ stage: "closed" })).status).toBe(200);
  });

  it("only assigns people in the same account", async () => {
    // profiles lookup returns nothing -> not a member of acc-1
    const res = await patch({ assignee_id: MEMBER });
    expect(res.status).toBe(400);
    const lookup = state.calls.find((c) => c.table === "profiles")!;
    expect(lookup.filters).toEqual(expect.arrayContaining([["eq", "account_id", "acc-1"]]));
  });

  it("returns 409 when someone else changed the job first", async () => {
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow(), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: [], error: null };
      return { data: null, error: null };
    };
    expect((await patch({ stage: "review" })).status).toBe(409);
    expect(state.calls.some((c) => c.table === "job_events")).toBe(false);
  });

  it("marks a job paid or not paid", async () => {
    const res = await patch({ paid: true });
    expect(res.status).toBe(200);
    expect(state.calls.find((c) => c.table === "jobs" && c.op === "update")!.payload).toEqual({ payment_status: "paid" });
    await patch({ paid: false });
    expect(state.calls.filter((c) => c.table === "jobs" && c.op === "update").at(-1)!.payload).toEqual({ payment_status: "unpaid" });
    expect((await patch({ paid: "yes" })).status).toBe(400);
  });

  it("rejects bad input and empty changes", async () => {
    expect((await patch({ due_date: "02/12/2026" })).status).toBe(400);
    expect((await patch({ stage: "nope" })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    const bad = await patchJob(new Request("http://x", { method: "PATCH", body: "{}" }), {
      params: Promise.resolve({ id: "not-a-uuid" }),
    });
    expect(bad.status).toBe(400);
  });
});

describe("POST /api/jobs/:id/acknowledgement", () => {
  const upload = (file: File | null, extra: Record<string, string> = {}) => {
    const form = new FormData();
    if (file) form.append("file", file);
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    return uploadAck(new Request("http://x", { method: "POST", body: form }), params);
  };
  const pdf = (bytes = 100) => new File([new Uint8Array(bytes)], "ack.pdf", { type: "application/pdf" });

  it("uploads to the account's folder and closes the job", async () => {
    const res = await upload(pdf(), { ack_number: " ARN-9 " });
    expect(res.status).toBe(200);
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0]).toMatch(new RegExp(`^account-acc-1/${JOB_ID}/\\d+-acknowledgement\\.pdf$`));
    const upd = state.calls.find((c) => c.table === "jobs" && c.op === "update")!;
    expect(upd.payload).toMatchObject({ stage: "closed", ack_number: "ARN-9", ack_file_path: state.uploads[0] });
  });

  it("rejects wrong file types, missing files and viewers", async () => {
    expect((await upload(new File(["<x>"], "a.html", { type: "text/html" }))).status).toBe(400);
    expect((await upload(null)).status).toBe(400);
    state.role = "viewer";
    expect((await upload(pdf())).status).toBe(403);
    expect(state.uploads).toHaveLength(0);
  });

  it("removes the uploaded file if saving the job fails", async () => {
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "select") return { data: jobRow(), error: null };
      if (c.table === "jobs" && c.op === "update") return { data: [], error: null };
      return { data: null, error: null };
    };
    const res = await upload(pdf());
    expect(res.status).toBe(409);
    expect(state.removed).toEqual(state.uploads);
  });
});

describe("GET / POST /api/jobs", () => {
  it("lists only this account's jobs and validates filters", async () => {
    state.role = "viewer";
    state.respond = () => ({ data: [jobRow()], error: null });
    const res = await listJobs(new Request("http://x/api/jobs?service=50%25_off&assignee=me"));
    expect(res.status).toBe(200);
    const q = state.calls[0];
    expect(q.filters).toEqual(
      expect.arrayContaining([
        ["eq", "account_id", "acc-1"],
        ["eq", "assignee_id", "user-me"],
        ["ilike", "service_name", "%50\\%\\_off%"],
      ]),
    );
    expect((await listJobs(new Request("http://x/api/jobs?stage=bogus"))).status).toBe(400);
    expect((await listJobs(new Request("http://x/api/jobs?assignee=x,y"))).status).toBe(400);
  });

  it("creates a job for this account and records it", async () => {
    state.respond = (c) =>
      c.table === "jobs" && c.op === "insert"
        ? { data: { id: JOB_ID, stage: "new", website_order_id: "ORD-7" }, error: null }
        : { data: null, error: null };
    const res = await createJob(
      new Request("http://x", {
        method: "POST",
        body: JSON.stringify({ service_name: "GST Registration", website_order_id: "ORD-7", website_item_id: "2" }),
      }),
    );
    expect(res.status).toBe(201);
    const ins = state.calls.find((c) => c.table === "jobs" && c.op === "insert")!;
    expect(ins.payload).toMatchObject({ account_id: "acc-1", website_order_id: "ORD-7", website_item_id: 2 });
    expect(state.calls.some((c) => c.table === "job_events" && c.op === "insert")).toBe(true);
  });

  it("creates offline jobs without a website order, numbering repeats on one receipt", async () => {
    let inserts = 0;
    state.respond = (c) => {
      if (c.table === "jobs" && c.op === "insert") {
        inserts++;
        // The first two references are taken (two services already on receipt R-1024).
        if (inserts <= 2) return { data: null, error: { code: "23505", message: "duplicate" } };
        return { data: { id: JOB_ID, stage: "new", ...(c.payload as object) }, error: null };
      }
      return { data: null, error: null };
    };
    const res = await createJob(
      new Request("http://x", {
        method: "POST",
        body: JSON.stringify({ service_name: "ITR filing", offline: true, offline_ref: "R 1024", website_item_id: "5" }),
      }),
    );
    expect(res.status).toBe(201);
    const orders = state.calls.filter((c) => c.table === "jobs" && c.op === "insert").map((c) => c.payload);
    expect(orders).toEqual([
      expect.objectContaining({ website_order_id: "OFF-R-1024", website_item_id: null }),
      expect.objectContaining({ website_order_id: "OFF-R-1024-2" }),
      expect.objectContaining({ website_order_id: "OFF-R-1024-3" }),
    ]);
    const body = await res.json();
    expect(body.job.website_order_url).toBeNull();
    const ev = state.calls.find((c) => c.table === "job_events" && c.op === "insert")!;
    expect(JSON.stringify(ev.payload)).toContain('"source":"offline"');

    state.calls = [];
    state.respond = (c) =>
      c.table === "jobs" && c.op === "insert"
        ? { data: { id: JOB_ID, stage: "new", ...(c.payload as object) }, error: null }
        : { data: null, error: null };
    const made = await createJob(new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true }) }));
    expect(made.status).toBe(201);
    expect((await made.json()).job.website_order_id).toMatch(/^OFF-\d{6}-[A-Z2-9]{4}$/);
    expect((await createJob(new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true, offline_ref: "<x>" }) }))).status).toBe(400);
  });

  it("pre-orders: creates a job marked not paid", async () => {
    state.respond = (c) =>
      c.table === "jobs" && c.op === "insert"
        ? { data: { id: JOB_ID, stage: "new", ...(c.payload as object) }, error: null }
        : { data: null, error: null };
    const res = await createJob(
      new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true, paid: false }) }),
    );
    expect(res.status).toBe(201);
    const ins = state.calls.find((c) => c.table === "jobs" && c.op === "insert")!;
    expect(ins.payload).toMatchObject({ payment_status: "unpaid" });

    // Paid (the default) doesn't send the column, so it works before migration 101.
    state.calls = [];
    await createJob(new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true }) }));
    expect(state.calls.find((c) => c.table === "jobs" && c.op === "insert")!.payload).not.toHaveProperty("payment_status");

    // Before migration 101, a not-paid job is refused rather than saved as paid.
    state.respond = (c) =>
      c.table === "jobs" && c.op === "insert"
        ? { data: null, error: { code: "PGRST204", message: "no payment_status column" } }
        : { data: null, error: null };
    const early = await createJob(
      new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true, paid: false }) }),
    );
    expect(early.status).toBe(503);
    expect((await early.json()).error).toContain("101");
  });

  it("makes a task a job: uses the task's client and assignee, then links the task", async () => {
    const TASK = "33333333-3333-4333-8333-333333333333";
    const CLIENT = "44444444-4444-4444-8444-444444444444";
    state.respond = (c) => {
      if (c.table === "action_items" && c.op === "select") {
        return { data: { id: TASK, job_id: null, contact_id: CLIENT, assignee_id: MEMBER }, error: null };
      }
      if (c.table === "contacts") return { data: { id: CLIENT }, error: null };
      if (c.table === "jobs" && c.op === "insert") return { data: { id: JOB_ID, stage: "new", ...(c.payload as object) }, error: null };
      return { data: null, error: null };
    };
    const res = await createJob(
      new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true, task_id: TASK }) }),
    );
    expect(res.status).toBe(201);
    expect(state.calls.find((c) => c.table === "jobs" && c.op === "insert")!.payload).toMatchObject({
      contact_id: CLIENT,
      assignee_id: MEMBER,
    });
    const link = state.calls.find((c) => c.table === "action_items" && c.op === "update")!;
    expect(link.payload).toEqual({ job_id: JOB_ID });
    expect(link.filters).toEqual(expect.arrayContaining([["eq", "id", TASK], ["is", "job_id", null]]));

    // A task already in a job is refused.
    state.respond = (c) =>
      c.table === "action_items" ? { data: { id: TASK, job_id: JOB_ID }, error: null } : { data: null, error: null };
    const again = await createJob(
      new Request("http://x", { method: "POST", body: JSON.stringify({ service_name: "GST", offline: true, task_id: TASK }) }),
    );
    expect(again.status).toBe(409);
  });

  it("filters the list by payment and attaches linked invoices", async () => {
    state.role = "viewer";
    state.respond = (c) => {
      if (c.table === "invoices") {
        return { data: [{ id: "inv-1", invoice_number: "INV-1", status: "paid", total_amount: 10, paid_amount: 10 }], error: null };
      }
      return {
        data: [
          jobRow({ id: "a" }),
          jobRow({ id: "b", payment_status: "unpaid" }),
          jobRow({ id: "c", payment_status: "unpaid", invoice_id: "inv-1" }),
        ],
        error: null,
      };
    };
    const owed = await (await listJobs(new Request("http://x/api/jobs?payment=owed"))).json();
    expect(owed.jobs.map((j: { id: string }) => j.id)).toEqual(["b"]);
    const all = await (await listJobs(new Request("http://x/api/jobs"))).json();
    expect(all.jobs.find((j: { id: string }) => j.id === "c").invoice.status).toBe("paid");
    expect((await listJobs(new Request("http://x/api/jobs?payment=bogus"))).status).toBe(400);
  });

  it("rejects bad new-job input", async () => {
    const post = (body: unknown) => createJob(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
    expect((await post({ website_order_id: "ORD-1" })).status).toBe(400);
    expect((await post({ service_name: "GST", website_order_id: "x%,a" })).status).toBe(400);
    expect((await post({ service_name: "GST", website_order_id: "ORD-1", website_item_id: "1.5" })).status).toBe(400);
    expect((await post({ service_name: "GST", website_order_id: "ORD-1", amount: -5 })).status).toBe(400);
    state.role = "viewer";
    expect((await post({ service_name: "GST", website_order_id: "ORD-1" })).status).toBe(403);
  });
});
