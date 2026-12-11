import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const w = vi.hoisted(() => ({
  shifts: [] as Row[],
  breaks: [] as Row[],
  device: { id: "dev-1", account_id: "acc-1", user_id: "user-1", device_name: "PC" } as Row | null,
  noFunction: false,
}));

// A tiny fake of the clock tables and wam_app_break (same rules as migration 105).
function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const rows = () => (table === "wam_shifts" ? w.shifts : w.breaks);
  const run = () => ({ data: rows().filter((r) => filters.every((f) => f(r))), error: null });
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    limit: () => b,
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

async function rpc(name: string, args: { p_user: string; p_action: string }) {
  if (w.noFunction) return { data: null, error: { code: "PGRST202", message: "function not found" } };
  expect(name).toBe("wam_app_break");
  const open = w.shifts.find((s) => s.user_id === args.p_user && s.status !== "completed");
  if (args.p_action === "start_break") {
    if (!open || open.status !== "active") return { data: null, error: { code: "22023", message: "You need to be working to take a break" } };
    open.status = "paused";
    w.breaks.push({ shift_id: open.id, started_at: "2026-12-11T08:00:00.000Z", ended_at: null });
  } else {
    if (!open || open.status !== "paused") return { data: null, error: { code: "22023", message: "You are not on a break" } };
    open.status = "active";
    w.breaks.filter((x) => x.shift_id === open.id && !x.ended_at).forEach((x) => (x.ended_at = "2026-12-11T08:15:00.000Z"));
  }
  return { data: open, error: null };
}

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: query, rpc }) }));
vi.mock("@/lib/workspace/tokens", () => ({
  deviceFromRequest: async (_a: unknown, req: Request) => (req.headers.get("authorization") ? w.device : null),
  isWorkspaceSchemaMissing: () => false,
}));

import { GET, POST } from "./route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const get = () => GET(new Request("http://x/api/workspace/shift", { headers: { authorization: "Bearer t" } }));
const post = (action: unknown) =>
  POST(
    new Request("http://x/api/workspace/shift", {
      method: "POST",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ action }),
    }),
  );

beforeEach(() => {
  __resetRateLimitForTests();
  w.shifts = [];
  w.breaks = [];
  w.noFunction = false;
  w.device = { id: "dev-1", account_id: "acc-1", user_id: "user-1", device_name: "PC" };
});

describe("/api/workspace/shift", () => {
  it("needs a paired device", async () => {
    expect((await GET(new Request("http://x/api/workspace/shift"))).status).toBe(401);
  });

  it("not clocked in: status none; an app break is refused (stays private)", async () => {
    expect(await (await get()).json()).toEqual({ status: "none", clocked_out_today: false, break_started_at: null });
    const res = await post("start_break");
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ status: "none" });
  });

  it("break started in the app shows on the CRM shift, and resumes", async () => {
    w.shifts.push({ id: "s1", user_id: "user-1", status: "active" });
    const started = await post("start_break");
    expect(started.status).toBe(200);
    expect(await started.json()).toEqual({ status: "paused", clocked_out_today: false, break_started_at: "2026-12-11T08:00:00.000Z" });
    expect(await (await post("resume")).json()).toMatchObject({ status: "active", break_started_at: null });
  });

  it("only break actions, never clock in or out", async () => {
    w.shifts.push({ id: "s1", user_id: "user-1", status: "active" });
    expect((await post("clock_out")).status).toBe(400);
    expect(w.shifts[0].status).toBe("active");
  });

  it("clocked out today: the app pauses tracking", async () => {
    w.shifts.push({ id: "s1", user_id: "user-1", status: "completed", clock_out: new Date().toISOString() });
    expect(await (await get()).json()).toMatchObject({ status: "none", clocked_out_today: true });
  });

  it("before migration 105: reading works, changing says it isn't set up", async () => {
    w.noFunction = true;
    w.shifts.push({ id: "s1", user_id: "user-1", status: "active" });
    expect((await get()).status).toBe(200);
    expect((await post("start_break")).status).toBe(503);
  });
});
