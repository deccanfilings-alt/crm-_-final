import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ bridge: [] as unknown[] }));

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ marker: "admin" }) }));
vi.mock("@/lib/bridge/process", () => ({
  processBridgeEvent: vi.fn(async (_admin: unknown, body: unknown) => {
    calls.bridge.push(body);
    return { status: 200, body: { ok: true, result: "processed" } };
  }),
}));

import { POST } from "./route";

const req = (body: string, auth = "Bearer test-secret") =>
  new Request("http://x/api/webhooks/orders", { method: "POST", headers: { authorization: auth }, body });

beforeEach(() => {
  process.env.WEBHOOK_SECRET = "test-secret";
  calls.bridge = [];
});

describe("orders webhook: transport rules (docs/bridge-events.md §1-§2, §6)", () => {
  it("401 for a wrong secret, in the contract's error format", async () => {
    const res = await POST(req("{}", "Bearer nope"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, code: "unauthorized", error: "Unauthorized", retryable: false });
  });

  it("503 not_ready when the CRM has no secret configured", async () => {
    delete process.env.WEBHOOK_SECRET;
    const res = await POST(req("{}"));
    expect(res.status).toBe(503);
    expect((await res.json()).retryable).toBe(true);
  });

  it("413 for bodies over 256 KB", async () => {
    const res = await POST(req(JSON.stringify({ schema_version: 1, pad: "x".repeat(256 * 1024) })));
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("payload_too_large");
    expect(calls.bridge).toHaveLength(0);
  });

  it("400 for invalid JSON or a non-object body", async () => {
    for (const body of ["{not json", "[1,2]", "null", '"text"']) {
      const res = await POST(req(body));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("invalid_payload");
    }
  });

  it("sends v1 bodies (schema_version present) to the bridge and returns its answer", async () => {
    const res = await POST(req(JSON.stringify({ schema_version: 1, event_type: "order_paid" })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, result: "processed" });
    expect(calls.bridge).toEqual([{ schema_version: 1, event_type: "order_paid" }]);
  });

  it("keeps legacy bodies (no schema_version) on the old path", async () => {
    const res = await POST(req(JSON.stringify({ event: "something_else" })));
    expect(res.status).toBe(400); // legacy: order_id or order_number is required
    expect(calls.bridge).toHaveLength(0);
  });
});
