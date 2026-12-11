import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createFakeDb } from "./fake-supabase";
import { MAX_ATTEMPTS, backoffMs, deliverOutbox, enqueueJobSync, retryJobSync, type SyncJob } from "./outbox";
import { computeSignature } from "./website-client";

const SECRET = "x".repeat(40);
const ENV = { WEBSITE_API_BASE_URL: "https://web.test", CRM_TO_WEBSITE_SECRET: SECRET };
const ACC = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";

function setup(jobOver: Partial<SyncJob> = {}) {
  const job: SyncJob = {
    id: JOB,
    account_id: ACC,
    stage: "preparing",
    stage_reason: null,
    website_order_id: "DCF-1",
    website_item_id: 312,
    last_website_status: "placed",
    ack_file_path: null,
    ack_number: null,
    ...jobOver,
  };
  const db = createFakeDb({ jobs: [{ ...job, sync_error: null, last_synced_at: null }] });
  const admin = db.client as SupabaseClient;
  return { db, admin, job };
}

const ok = (result = "processed") =>
  new Response(JSON.stringify({ ok: true, result, details: {} }), { status: 200 });
const fail = (status: number, code: string, retryable: boolean) =>
  new Response(JSON.stringify({ ok: false, code, error: code, retryable }), { status });

let clock = Date.parse("2026-12-03T10:00:00.000Z");
const now = () => new Date(clock);

describe("enqueueJobSync", () => {
  it("queues nothing when the website link isn't configured", async () => {
    const { db, admin, job } = setup();
    expect(await enqueueJobSync(admin, job, { env: {} })).toEqual({ queued: 0, skipped: "not_configured" });
    expect(db.tables.integration_outbox ?? []).toHaveLength(0);
  });

  it("queues nothing for a job without a website item", async () => {
    const { admin, job } = setup({ website_item_id: null });
    expect(await enqueueJobSync(admin, job, { env: ENV })).toMatchObject({ skipped: "not_a_website_item" });
  });

  it("queues the mapped status with origin crm and a fresh event_id", async () => {
    const { db, admin, job } = setup();
    expect(await enqueueJobSync(admin, job, { env: ENV })).toEqual({ queued: 1 });
    const [row] = db.tables.integration_outbox;
    expect(row).toMatchObject({ kind: "item_status", status: "pending", attempts: 0, job_id: JOB });
    expect(row.payload).toEqual({
      event_id: row.event_id,
      origin: "crm",
      order_id: "DCF-1",
      item_id: 312,
      status: "in_progress",
    });
  });

  it("skips when the website already has that status (no echo)", async () => {
    const { db, admin, job } = setup({ stage: "review", last_website_status: "in_progress" });
    expect(await enqueueJobSync(admin, job, { env: ENV })).toMatchObject({ queued: 0, skipped: "nothing_to_send" });
    expect(db.tables.integration_outbox ?? []).toHaveLength(0);
  });

  it("compares with a status still waiting in the queue", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV }); // in_progress queued
    expect(await enqueueJobSync(admin, { ...job, stage: "review" }, { env: ENV })).toMatchObject({ queued: 0 });
    expect(db.tables.integration_outbox).toHaveLength(1);
  });

  it("never takes the website back from completed (Nidhin's order, 5 Dec 2026)", async () => {
    // Website: completed. CRM job moved Filed -> Review -> Filed, or re-opened.
    for (const stage of ["filed", "review", "preparing", "new", "awaiting_client"] as const) {
      const { db, admin, job } = setup({ stage, last_website_status: "completed" });
      expect(await enqueueJobSync(admin, job, { env: ENV })).toMatchObject({ queued: 0, skipped: "nothing_to_send" });
      expect(db.tables.integration_outbox ?? []).toHaveLength(0);
    }
  });

  it("also when completed is still waiting in the queue", async () => {
    const { db, admin, job } = setup({ stage: "closed", ack_waived_reason: "x" } as Partial<SyncJob>);
    await enqueueJobSync(admin, job, { env: ENV }); // completed queued
    expect(await enqueueJobSync(admin, { ...job, stage: "filed" }, { env: ENV })).toMatchObject({ queued: 0 });
    expect(db.tables.integration_outbox.map((r: { payload: { status: string } }) => r.payload.status)).toEqual(["completed"]);
  });

  it("sends the reason with rejected", async () => {
    const { db, admin, job } = setup({ stage: "awaiting_client", stage_reason: "Send the PAN card" });
    await enqueueJobSync(admin, job, { env: ENV });
    expect(db.tables.integration_outbox[0].payload).toMatchObject({ status: "rejected", reason: "Send the PAN card" });
  });

  it("never sends cancelled", async () => {
    const { admin, job } = setup({ stage: "cancelled" });
    expect(await enqueueJobSync(admin, job, { env: ENV })).toMatchObject({ queued: 0 });
  });

  it("on close: the acknowledgement first, then completed", async () => {
    const { db, admin, job } = setup({
      stage: "closed",
      last_website_status: "in_progress",
      ack_file_path: "account-a/j/1-acknowledgement.pdf",
      ack_number: "ARN1",
    });
    expect(await enqueueJobSync(admin, job, { env: ENV, acknowledgement: true, now: now() })).toEqual({ queued: 2 });
    const rows = db.tables.integration_outbox;
    expect(rows.map((r) => r.kind)).toEqual(["acknowledgement", "item_status"]);
    expect(String(rows[0].created_at) < String(rows[1].created_at)).toBe(true);
    expect(rows[1].payload).toMatchObject({ status: "completed" });
  });

  it("marks the job when the outbox table is missing", async () => {
    const { db, admin, job } = setup();
    db.missing.add("integration_outbox");
    expect(await enqueueJobSync(admin, job, { env: ENV })).toEqual({ queued: 0 });
    expect(db.tables.jobs[0].sync_error).toMatch(/outbox unavailable/);
  });
});

describe("deliverOutbox", () => {
  it("does nothing when not configured", async () => {
    const { admin } = setup();
    expect(await deliverOutbox(admin, { env: {} })).toMatchObject({ configured: false, sent: 0 });
  });

  it("sends a signed status and records it on the job", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    const fetchImpl = vi.fn(async () => ok());
    clock += 1000;
    const summary = await deliverOutbox(admin, { env: ENV, now, fetchImpl });
    expect(summary).toMatchObject({ sent: 1, failed: 0 });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://web.test/api/integrations/crm/order-items/status");
    const body = Buffer.from(init.body as Uint8Array);
    expect(init.headers["X-DF-Signature"]).toBe(computeSignature(SECRET, init.headers["X-DF-Timestamp"], body));
    expect(JSON.parse(body.toString())).toMatchObject({ origin: "crm", status: "in_progress", item_id: 312 });

    expect(db.tables.integration_outbox[0]).toMatchObject({ status: "sent", attempts: 1, last_error: null });
    expect(db.tables.jobs[0]).toMatchObject({ last_website_status: "in_progress", sync_error: null });
    expect(db.tables.jobs[0].last_synced_at).toBeTruthy();
  });

  it("treats ignored and duplicate as done", async () => {
    for (const result of ["ignored", "duplicate"]) {
      const { db, admin, job } = setup();
      await enqueueJobSync(admin, job, { env: ENV, now: now() });
      clock += 1000;
      await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => ok(result) });
      expect(db.tables.integration_outbox[0].status).toBe("sent");
    }
  });

  it("uploads the acknowledgement before sending completed", async () => {
    const { db, admin, job } = setup({
      stage: "closed",
      last_website_status: "in_progress",
      ack_file_path: "account-a/j/1-acknowledgement.pdf",
      ack_number: "ARN1",
    });
    await enqueueJobSync(admin, job, { env: ENV, acknowledgement: true, now: now() });
    clock += 1000;
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(url);
      return ok();
    });
    const downloadAck = vi.fn(async () => ({ data: Buffer.from("%PDF-1.4"), contentType: "application/pdf" }));
    await deliverOutbox(admin, { env: ENV, now, fetchImpl, downloadAck });
    expect(calls).toEqual([
      "https://web.test/api/integrations/crm/orders/DCF-1/acknowledgement",
      "https://web.test/api/integrations/crm/order-items/status",
    ]);
    expect(downloadAck).toHaveBeenCalledWith("account-a/j/1-acknowledgement.pdf");
    expect(db.tables.jobs[0].last_website_status).toBe("completed");
  });

  it("holds completed back while the acknowledgement is retrying", async () => {
    const { db, admin, job } = setup({
      stage: "closed",
      last_website_status: "in_progress",
      ack_file_path: "account-a/j/1-acknowledgement.pdf",
    });
    await enqueueJobSync(admin, job, { env: ENV, acknowledgement: true, now: now() });
    clock += 1000;
    const fetchImpl = vi.fn(async () => fail(500, "internal_error", true));
    const summary = await deliverOutbox(admin, {
      env: ENV,
      now,
      fetchImpl,
      downloadAck: async () => ({ data: Buffer.from("%PDF"), contentType: "application/pdf" }),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ retrying: 1, waiting: 1, sent: 0 });
    expect(db.tables.integration_outbox.map((r) => r.status)).toEqual(["pending", "pending"]);
  });

  it("retries a retryable error later, keeping the event_id, and flags the job", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    clock += 1000;
    await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => fail(503, "not_configured", true), random: () => 0 });
    const row = db.tables.integration_outbox[0];
    expect(row).toMatchObject({ status: "pending", attempts: 1 });
    expect(Date.parse(String(row.next_attempt_at)) - clock).toBe(30_000);
    expect(db.tables.jobs[0].sync_error).toMatch(/^Retrying: /);

    // Not due yet: nothing is sent.
    const fetchImpl = vi.fn(async () => ok());
    await deliverOutbox(admin, { env: ENV, now, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();

    clock += 31_000;
    await deliverOutbox(admin, { env: ENV, now, fetchImpl });
    const sentBody = JSON.parse(Buffer.from((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as Uint8Array).toString());
    expect(sentBody.event_id).toBe(row.event_id);
    expect(db.tables.integration_outbox[0]).toMatchObject({ status: "sent", attempts: 2 });
    expect(db.tables.jobs[0].sync_error).toBeNull();
  });

  it("fails at once on a non-retryable error", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    clock += 1000;
    const summary = await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => fail(404, "not_found", false) });
    expect(summary.failed).toBe(1);
    expect(db.tables.integration_outbox[0].status).toBe("failed");
    expect(db.tables.jobs[0].sync_error).toMatch(/not_found/);
    expect(db.tables.jobs[0].sync_error).not.toMatch(/^Retrying/);
  });

  it(`gives up after ${MAX_ATTEMPTS} attempts`, async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    db.tables.integration_outbox[0].attempts = MAX_ATTEMPTS - 1;
    clock += 1000;
    await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => fail(500, "internal_error", true) });
    expect(db.tables.integration_outbox[0]).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });
  });

  it("refuses a WEBP acknowledgement for good", async () => {
    const { db, admin, job } = setup({ stage: "filed", last_website_status: "in_progress", ack_file_path: "a/j/1.webp" });
    await enqueueJobSync(admin, job, { env: ENV, acknowledgement: true, now: now() });
    clock += 1000;
    const fetchImpl = vi.fn(async () => ok());
    await deliverOutbox(admin, { env: ENV, now, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.tables.integration_outbox[0]).toMatchObject({ status: "failed" });
    expect(db.tables.jobs[0].sync_error).toMatch(/PDF, PNG or JPEG/);
  });

  it("takes back a row left 'sending' by a crashed worker", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    Object.assign(db.tables.integration_outbox[0], {
      status: "sending",
      attempts: 1,
      locked_until: new Date(clock - 1000).toISOString(),
    });
    clock += 1000;
    const summary = await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => ok() });
    expect(summary.sent).toBe(1);
  });
});

describe("retryJobSync", () => {
  it("puts failed rows back with the same event_id", async () => {
    const { db, admin, job } = setup();
    await enqueueJobSync(admin, job, { env: ENV, now: now() });
    clock += 1000;
    await deliverOutbox(admin, { env: ENV, now, fetchImpl: async () => fail(404, "not_found", false) });
    const eventId = db.tables.integration_outbox[0].event_id;

    const out = await retryJobSync(admin, job, { env: ENV, now: now() });
    expect(out).toMatchObject({ requeued: 1, queued: 0 });
    expect(db.tables.integration_outbox).toHaveLength(1);
    expect(db.tables.integration_outbox[0]).toMatchObject({ status: "pending", attempts: 0, event_id: eventId });
    expect(db.tables.jobs[0].sync_error).toBeNull();
  });
});

describe("backoffMs (contract §7)", () => {
  it("30 s, 1 min, 5 min, 15 min, then hourly, plus up to 20% jitter", () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => backoffMs(n, () => 0))).toEqual([
      30_000, 60_000, 300_000, 900_000, 3_600_000, 3_600_000,
    ]);
    expect(backoffMs(1, () => 1)).toBe(36_000);
  });
});
