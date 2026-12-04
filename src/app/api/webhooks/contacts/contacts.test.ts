import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bridgeOk: true,
  inserted: [] as Array<Record<string, unknown>>,
  existing: null as Record<string, unknown> | null,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table !== "contacts") throw new Error(`unexpected table ${table}`);
      return {
        insert: (row: Record<string, unknown>) => {
          state.inserted.push(row);
          return { select: () => ({ single: async () => ({ data: { id: "c-1", ...row }, error: null }) }) };
        },
        update: () => ({ eq: async () => ({ error: null }) }),
      };
    },
  }),
}));
vi.mock("@/lib/bridge/account", () => ({
  loadBridgeContext: async () =>
    state.bridgeOk
      ? { ok: true, ctx: { accountId: "bridge-acc", ownerUserId: "bridge-owner" } }
      : { ok: false, error: "BRIDGE_ACCOUNT_ID is not set" },
}));
vi.mock("@/lib/contacts/dedupe", () => ({
  findExistingContact: vi.fn(async (_db: unknown, accountId: string) => {
    expect(accountId).toBe("bridge-acc");
    return state.existing;
  }),
  isUniqueViolation: () => false,
  canonicalPhone: (p: string) => p.trim(),
}));

import { POST } from "./route";

const call = (body: unknown, auth = "Bearer test-secret") =>
  POST(new Request("http://x", { method: "POST", headers: { authorization: auth }, body: JSON.stringify(body) }));

beforeEach(() => {
  process.env.WEBHOOK_SECRET = "test-secret";
  state.bridgeOk = true;
  state.inserted = [];
  state.existing = null;
});

describe("POST /api/webhooks/contacts (website signups)", () => {
  it("files the new contact under BRIDGE_ACCOUNT_ID and its owner", async () => {
    const res = await call({ name: "Asha", phone: "+919800000001" });
    expect(res.status).toBe(200);
    expect(state.inserted).toEqual([expect.objectContaining({ account_id: "bridge-acc", user_id: "bridge-owner", name: "Asha" })]);
  });

  it("503 (retryable) and nothing written when the bridge account isn't configured", async () => {
    state.bridgeOk = false;
    const res = await call({ name: "Asha", phone: "+919800000001" });
    expect(res.status).toBe(503);
    expect(state.inserted).toHaveLength(0);
  });

  it("an existing contact in that account is reused, not duplicated", async () => {
    state.existing = { id: "c-9", phone: "+919800000001", name: "Asha", email: null, company: null };
    const res = await call({ phone: "+919800000001", email: "a@example.com" });
    expect(res.status).toBe(200);
    expect((await res.json()).wasExisting).toBe(true);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects a wrong secret and a missing phone", async () => {
    expect((await call({ phone: "1" }, "Bearer nope")).status).toBe(401);
    expect((await call({ name: "x" })).status).toBe(400);
  });
});
