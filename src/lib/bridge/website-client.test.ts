import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import {
  buildMultipart,
  classifyResponse,
  computeSignature,
  getJson,
  postJson,
  postMultipart,
  websiteConfig,
} from "./website-client";

const SECRET = "s".repeat(40);
const cfg = { baseUrl: "https://web.test", secret: SECRET };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("signing (contract §12.2)", () => {
  it("matches the contract's test vector", () => {
    expect(computeSignature("k", 1700000000, '{"a":1}')).toBe(
      "1b6ad1bc9bf48c52ce01939866d5877c6cc4e87ddad27e16673cb8c4964394a3",
    );
  });

  it("signs the exact JSON bytes sent", async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: "processed" }));
    const nowMs = 1_800_000_000_000;
    await postJson(cfg, "/x", { b: 2, a: "é" }, { fetchImpl, nowMs });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://web.test/x");
    const sent = Buffer.from(init.body as Uint8Array);
    expect(init.headers["X-DF-Timestamp"]).toBe("1800000000");
    expect(init.headers["X-DF-Signature"]).toBe(
      createHmac("sha256", SECRET).update("1800000000.").update(sent).digest("hex"),
    );
  });

  it("signs a GET's path and query exactly as requested", async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, items: [] }));
    const pq = "/api/integrations/crm/orders?updated_since=2026-01-01T00%3A00%3A00%2B05%3A30&limit=500";
    await getJson(cfg, pq, { fetchImpl, nowMs: 1_800_000_000_000 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe(`https://web.test${pq}`);
    expect(init.headers["X-DF-Signature"]).toBe(computeSignature(SECRET, 1800000000, pq));
  });

  it("signs the whole multipart body, boundaries included", async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: "processed" }));
    await postMultipart(
      cfg,
      "/ack",
      { event_id: "e1", item_id: "3" },
      { name: "a.pdf", contentType: "application/pdf", data: Buffer.from("%PDF-1.4") },
      { fetchImpl, nowMs: 1_800_000_000_000 },
    );
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    const sent = Buffer.from(init.body as Uint8Array);
    expect(init.headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=----dfcrm/);
    expect(init.headers["X-DF-Signature"]).toBe(computeSignature(SECRET, 1800000000, sent));
    expect(sent.toString()).toContain('name="file"; filename="a.pdf"');
  });

  it("builds a parseable multipart body", async () => {
    const { boundary, body } = buildMultipart(
      { event_id: "e1", item_id: "3" },
      { name: "a.pdf", contentType: "application/pdf", data: Buffer.from("%PDF") },
      "BOUNDARY",
    );
    const form = await new Response(new Uint8Array(body), {
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    }).formData();
    expect(form.get("event_id")).toBe("e1");
    expect(form.get("item_id")).toBe("3");
    const file = form.get("file") as File;
    expect(file.name).toBe("a.pdf");
    expect(await file.text()).toBe("%PDF");
  });
});

describe("websiteConfig", () => {
  it("needs both settings and a 32+ character secret", () => {
    expect(websiteConfig({})).toBeNull();
    expect(websiteConfig({ WEBSITE_API_BASE_URL: "https://x", CRM_TO_WEBSITE_SECRET: "short" })).toBeNull();
    expect(websiteConfig({ WEBSITE_API_BASE_URL: "ftp://x", CRM_TO_WEBSITE_SECRET: SECRET })).toBeNull();
    expect(websiteConfig({ WEBSITE_API_BASE_URL: "https://x.com/", CRM_TO_WEBSITE_SECRET: SECRET })).toEqual({
      baseUrl: "https://x.com",
      secret: SECRET,
    });
  });
});

describe("classifyResponse (contract §12.4)", () => {
  it("processed / ignored / duplicate are done", async () => {
    for (const result of ["processed", "ignored", "duplicate"]) {
      const out = await classifyResponse(json(200, { ok: true, result }));
      expect(out).toMatchObject({ kind: "done", result });
    }
  });

  it("uses the website's retryable flag", async () => {
    expect(await classifyResponse(json(404, { ok: false, code: "not_found", error: "x", retryable: false }))).toMatchObject({
      kind: "error",
      code: "not_found",
      retryable: false,
    });
    expect(await classifyResponse(json(503, { ok: false, code: "not_configured", error: "x", retryable: true }))).toMatchObject({
      retryable: true,
    });
  });

  it("without a body, 5xx and 429 retry and 4xx don't", async () => {
    expect(await classifyResponse(new Response("bad gateway", { status: 502 }))).toMatchObject({ retryable: true });
    expect(await classifyResponse(new Response("", { status: 429 }))).toMatchObject({ retryable: true });
    expect(await classifyResponse(new Response("", { status: 401 }))).toMatchObject({ retryable: false });
  });

  it("a network error retries", async () => {
    const out = await postJson(cfg, "/x", {}, { fetchImpl: async () => Promise.reject(new TypeError("fetch failed")) });
    expect(out).toMatchObject({ kind: "error", code: "network_error", retryable: true });
  });
});
