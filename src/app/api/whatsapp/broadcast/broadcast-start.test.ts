import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "agent" as "owner" | "admin" | "agent" | "viewer",
  updates: [] as Array<{ table: string; payload: unknown; filters: Array<[string, string, unknown]> }>,
  rowsMatched: 1,
  dbError: null as null | { message: string },
  processed: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "user-me" } } }) } }),
}));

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
      return { userId: "user-me", accountId: "acc-1", role: state.role };
    },
    toErrorResponse: (err: { status?: number; message?: string }) =>
      NextResponse.json({ error: err.message }, { status: err.status ?? 500 }),
  };
});

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const entry = { table, payload: undefined as unknown, filters: [] as Array<[string, string, unknown]> };
      const b: Record<string, unknown> = {};
      const chain = (op: string) => (col: string, val: unknown) => {
        entry.filters.push([op, col, val]);
        return b;
      };
      Object.assign(b, {
        update: (p: unknown) => {
          entry.payload = p;
          state.updates.push(entry);
          return b;
        },
        eq: chain("eq"),
        is: chain("is"),
        gte: chain("gte"),
        select: async () =>
          state.dbError
            ? { data: null, error: state.dbError }
            : { data: Array.from({ length: state.rowsMatched }, () => ({ id: "x" })), error: null },
      });
      return b;
    },
  }),
}));

vi.mock("@/lib/whatsapp/broadcast-engine", () => ({
  processBroadcast: vi.fn(async (_admin: unknown, id: string) => {
    state.processed.push(id);
    return {};
  }),
}));

import { POST } from "./route";
import { FRESH_BROADCAST_WINDOW_MS } from "@/lib/whatsapp/broadcast-start-guard";

const BID = "11111111-1111-4111-8111-111111111111";
const start = (broadcastId: unknown) =>
  POST(new Request("http://x", { method: "POST", body: JSON.stringify({ broadcastId }) }) as never);

beforeEach(() => {
  state.role = "agent";
  state.updates = [];
  state.rowsMatched = 1;
  state.dbError = null;
  state.processed = [];
});

describe("POST /api/whatsapp/broadcast { broadcastId } (start an existing broadcast)", () => {
  it("starts a fresh broadcast in the caller's account exactly once", async () => {
    const before = Date.now();
    const res = await start(BID);
    expect(res.status).toBe(200);
    expect(state.processed).toEqual([BID]);

    const u = state.updates[0];
    expect(u.table).toBe("broadcasts");
    expect(u.filters).toEqual(
      expect.arrayContaining([
        ["eq", "id", BID],
        ["eq", "account_id", "acc-1"],
        ["eq", "status", "sending"],
        ["is", "heartbeat_at", null],
        ["eq", "sent_count", 0],
      ]),
    );
    const since = Date.parse(u.filters.find((f) => f[1] === "created_at")![2] as string);
    expect(before - since).toBeGreaterThanOrEqual(FRESH_BROADCAST_WINDOW_MS - 1000);
    expect(before - since).toBeLessThanOrEqual(FRESH_BROADCAST_WINDOW_MS + 1000);
  });

  it("refuses old, running, interrupted or other-account broadcasts (no matching row): nothing is sent", async () => {
    state.rowsMatched = 0;
    const res = await start(BID);
    expect(res.status).toBe(409);
    expect(state.processed).toEqual([]);
  });

  it("refuses viewers before touching the database", async () => {
    state.role = "viewer";
    const res = await start(BID);
    expect(res.status).toBe(403);
    expect(state.updates).toHaveLength(0);
    expect(state.processed).toEqual([]);
  });

  it("refuses malformed ids and database errors without sending", async () => {
    expect((await start("1; drop")).status).toBe(400);
    state.dbError = { message: "boom" };
    expect((await start(BID)).status).toBe(500);
    expect(state.processed).toEqual([]);
  });
});
