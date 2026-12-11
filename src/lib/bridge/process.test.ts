import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createFakeDb, type FakeDb } from "./fake-supabase";

// Contacts: match on the last 10 digits, like the real dedupe.
vi.mock("@/lib/contacts/dedupe", () => {
  const last10 = (p: string) => String(p).replace(/\D/g, "").slice(-10);
  return {
    canonicalPhone: (p: string) => {
      const d = String(p).replace(/\D/g, "");
      return d.length === 10 ? `91${d}` : d;
    },
    isUniqueViolation: (e: { code?: string }) => e?.code === "23505",
    findExistingContact: async (
      db: { from: (t: string) => ReturnType<typeof JSON.parse> },
      accountId: string,
      phone: string,
    ) => {
      const { data } = await db.from("contacts").select("*").eq("account_id", accountId);
      return (data as Array<{ phone: string }>).find((c) => last10(c.phone) === last10(phone)) ?? null;
    },
  };
});

import { processBridgeEvent } from "./process";
import { orderPaidEventId } from "./events";

const ACC = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "a0000000-0000-4000-8000-0000000000a1";
const ENV = { BRIDGE_ACCOUNT_ID: ACC };

const doc = readFileSync(join(process.cwd(), "docs/bridge-events.md"), "utf8");
const section4 = doc.slice(doc.indexOf("## 4. Event types"), doc.indexOf("## 5."));
const examples = [...section4.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
const example = (type: string): ReturnType<typeof JSON.parse> => structuredClone(examples.find((e) => e.event_type === type));

let db: FakeDb;
const send = (body: unknown, env: Record<string, string | undefined> = ENV) =>
  processBridgeEvent(db.client as SupabaseClient, body, env);
const jobs = () => db.tables.jobs ?? [];
const events = () => db.tables.job_events ?? [];
const tasks = () => db.tables.action_items ?? [];

beforeEach(() => {
  db = createFakeDb(
    { accounts: [{ id: ACC, owner_user_id: OWNER }], contacts: [], jobs: [], job_events: [], action_items: [], integration_inbox_events: [] },
    {
      jobs: [["account_id", "website_order_id", "website_item_id"]],
      integration_inbox_events: [["event_id"]],
    },
  );
});

describe("configuration", () => {
  it("needs BRIDGE_ACCOUNT_ID (no guessing) and an existing account", async () => {
    expect((await send(example("order_paid"), {})).status).toBe(503);
    const r = await send(example("order_paid"), { BRIDGE_ACCOUNT_ID: "bbbbbbbb-0000-4000-8000-000000000002" });
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ code: "not_ready", retryable: true });
    expect(jobs()).toHaveLength(0);
  });

  it("answers 503 not_ready while migration 084 isn't applied", async () => {
    db.missing.add("integration_inbox_events");
    const r = await send(example("order_paid"));
    expect(r.status).toBe(503);
    expect(jobs()).toHaveLength(0);
  });

  it("rejects invalid payloads as 400, not retryable", async () => {
    const e = example("order_paid");
    e.items[0].amount = 2999;
    const r = await send(e);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ ok: false, code: "invalid_payload", retryable: false });
  });
});

describe("order_paid", () => {
  it("creates the client and one job per item (docs_received when documents came first)", async () => {
    const r = await send(example("order_paid"));
    expect(r).toMatchObject({ status: 200, body: { ok: true, result: "processed", details: { jobs_created: 2, jobs_existing: 0 } } });
    expect(db.tables.contacts).toEqual([
      expect.objectContaining({ account_id: ACC, user_id: OWNER, name: "Priya Sharma", phone: "919876543210" }),
    ]);
    expect(jobs().map((j) => [j.website_item_id, j.stage, j.service_category, j.amount])).toEqual([
      [311, "new", "GST", "2999.00"],
      [312, "docs_received", "Trademark", "6499.00"],
    ]);
    expect(events().filter((e) => e.event_type === "created")).toHaveLength(2);
    expect(db.tables.integration_inbox_events[0]).toMatchObject({ status: "processed" });
  });

  it("the same event again is a duplicate; nothing happens twice", async () => {
    await send(example("order_paid"));
    const again = await send(example("order_paid"));
    expect(again.body).toMatchObject({ ok: true, result: "duplicate" });
    expect(jobs()).toHaveLength(2);
    expect(db.tables.contacts).toHaveLength(1);
  });

  it("same event_id with a different body is a 409 conflict", async () => {
    await send(example("order_paid"));
    const e = example("order_paid");
    e.items[0].amount = "1.00";
    const r = await send(e);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "event_id_conflict", retryable: false });
  });

  it("reuses an existing client found by phone in another format", async () => {
    db.tables.contacts.push({ id: "c-1", account_id: ACC, name: "Priya", phone: "9876543210" });
    await send(example("order_paid"));
    expect(db.tables.contacts).toHaveLength(1);
    expect(jobs().every((j) => j.contact_id === "c-1")).toBe(true);
  });

  it("a new client's jobs wait unassigned (front office) and the client is marked as from the website", async () => {
    await send(example("order_paid"));
    expect(jobs().every((j) => (j.assignee_id ?? null) === null)).toBe(true);
    expect(db.tables.contacts[0]).toMatchObject({ source: "website" });
  });

  it("an existing client's order goes straight to whoever handles them", async () => {
    const RAVI = "b0000000-0000-4000-8000-0000000000b1";
    db.tables.contacts.push({ id: "c-1", account_id: ACC, name: "Priya", phone: "9876543210", handled_by: RAVI, source: "referral" });
    await send(example("order_paid"));
    expect(jobs().map((j) => j.assignee_id)).toEqual([RAVI, RAVI]);
    expect(events().find((e) => e.event_type === "created")?.details).toMatchObject({ assigned_to_handler: RAVI });
    expect(db.tables.contacts[0].source).toBe("referral"); // never overwritten
    // They're told, once per job; nobody is told about unassigned jobs.
    const notes = (db.tables.notifications ?? []) as Array<Record<string, unknown>>;
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ user_id: RAVI, type: "job_assigned", account_id: ACC });
    expect(String(notes[0].link)).toMatch(/^\/jobs\?job=/);
    await send(example("order_paid")); // duplicate: no second notice
    expect(db.tables.notifications).toHaveLength(2);
  });

  it("no notice for a new client's unassigned jobs", async () => {
    await send(example("order_paid"));
    expect(db.tables.notifications ?? []).toHaveLength(0);
  });

  it("never duplicates jobs, even if the inbox record was lost", async () => {
    await send(example("order_paid"));
    db.tables.integration_inbox_events = [];
    const r = await send(example("order_paid"));
    expect(r.body).toMatchObject({ result: "processed", details: { jobs_created: 0, jobs_existing: 2 } });
    expect(jobs()).toHaveLength(2);
  });

  it("a failure is marked failed and the retry takes over", async () => {
    db.failNextWrite.add("jobs");
    const first = await send(example("order_paid"));
    expect(first.status).toBe(500);
    expect(first.body).toMatchObject({ code: "internal_error", retryable: true });
    expect(db.tables.integration_inbox_events[0]).toMatchObject({ status: "failed" });

    const retry = await send(example("order_paid"));
    expect(retry.body).toMatchObject({ result: "processed" });
    expect(db.tables.integration_inbox_events[0]).toMatchObject({ status: "processed", attempts: 2 });
    expect(jobs()).toHaveLength(2);
  });

  it("an event being processed right now answers 503 busy", async () => {
    db.tables.integration_inbox_events.push({
      event_id: orderPaidEventId("DF-2026-0142"),
      status: "processing",
      payload_hash: (await import("./events")).payloadHash(example("order_paid")),
      attempts: 1,
      updated_at: new Date().toISOString(),
    });
    const r = await send(example("order_paid"));
    expect(r.status).toBe(503);
    expect(jobs()).toHaveLength(0);
  });
});

describe("documents_uploaded", () => {
  it("moves New / Awaiting client jobs to Docs received and completes their open tasks", async () => {
    await send(example("order_paid"));
    const job311 = jobs().find((j) => j.website_item_id === 311)!;
    tasks().push({ id: "t-1", job_id: job311.id, status: "todo" }, { id: "t-2", job_id: "other", status: "todo" });

    const r = await send(example("documents_uploaded"));
    expect(r.body).toMatchObject({ result: "processed", details: { jobs_moved: 1, tasks_completed: 1 } });
    expect(job311.stage).toBe("docs_received");
    expect(tasks().find((t) => t.id === "t-1")!.status).toBe("completed");
    expect(tasks().find((t) => t.id === "t-2")!.status).toBe("todo");
    const ev = events().find((e) => e.event_type === "stage_changed")!;
    expect(ev.details).toMatchObject({ documents: [{ document_id: 9051, folder: "KYC" }] });
  });

  it("is ignored before the order is paid, or when jobs are past that point", async () => {
    expect((await send(example("documents_uploaded"))).body).toMatchObject({ result: "ignored" });
    await send(example("order_paid"));
    jobs().forEach((j) => (j.stage = "review"));
    const e = example("documents_uploaded");
    e.event_id = "0b7d9e44-5a1f-4f8e-8c2d-77a1e9b0c3f6";
    expect((await send(e)).body).toMatchObject({ result: "ignored" });
  });
});

describe("item_status_changed", () => {
  const status = (status: string, id: string, extra: Record<string, unknown> = {}) => {
    const e = example("item_status_changed");
    Object.assign(e, { status, event_id: id, ...extra });
    return e;
  };

  it("rejected -> Awaiting client with the reason", async () => {
    await send(example("order_paid"));
    const r = await send(example("item_status_changed"));
    expect(r.body).toMatchObject({ result: "processed", details: { to_stage: "awaiting_client" } });
    const job = jobs().find((j) => j.website_item_id === 312)!;
    expect(job).toMatchObject({ stage: "awaiting_client", stage_reason: "Upload a clearer copy of the trademark logo" });
  });

  it("completed closes the job, with no acknowledgement task (11 Dec 2026)", async () => {
    await send(example("order_paid"));
    await send(status("completed", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a11"));
    const job = jobs().find((j) => j.website_item_id === 312)!;
    expect(job).toMatchObject({ stage: "closed", ack_waived_reason: "Marked completed on the website", last_website_status: "completed" });
    expect(job.closed_at).toBeTruthy();
    expect(tasks()).toEqual([]);

    // A second "completed" changes nothing.
    const again = await send(status("completed", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a12"));
    expect(again.body).toMatchObject({ result: "ignored" });
  });

  it("remembers what the website shows, so the CRM doesn't echo it back", async () => {
    await send(example("order_paid"));
    expect(jobs().every((j) => j.last_website_status === "placed")).toBe(true);
    await send(status("in_progress", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a16"));
    const job = jobs().find((j) => j.website_item_id === 312)!;
    expect(job).toMatchObject({ stage: "preparing", last_website_status: "in_progress" });
  });

  it("in_progress doesn't move a job back from Review", async () => {
    await send(example("order_paid"));
    jobs().find((j) => j.website_item_id === 312)!.stage = "review";
    const r = await send(status("in_progress", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a13"));
    expect(r.body).toMatchObject({ result: "ignored" });
  });

  it("ignores closed jobs and unknown items", async () => {
    await send(example("order_paid"));
    jobs().find((j) => j.website_item_id === 312)!.stage = "closed";
    expect((await send(status("placed", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a14"))).body).toMatchObject({ result: "ignored" });
    expect((await send(status("placed", "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a15", { item_id: 999 }))).body).toMatchObject({
      result: "ignored",
    });
  });
});

describe("order_cancelled", () => {
  it("moves the item's job to Cancelled", async () => {
    await send(example("order_paid"));
    const r = await send(example("order_cancelled"));
    expect(r.body).toMatchObject({ result: "processed", details: { jobs_cancelled: 1 } });
    expect(jobs().find((j) => j.website_item_id === 312)!.stage).toBe("cancelled");
    expect(jobs().find((j) => j.website_item_id === 311)!.stage).toBe("new");
    const ev = events().find((e) => e.to_stage === "cancelled")!;
    expect(ev.details).toMatchObject({ kind: "refund" });
  });

  it("cancels the cancelled job's open tasks, logged, and leaves others alone", async () => {
    await send(example("order_paid"));
    const j312 = jobs().find((j) => j.website_item_id === 312)!;
    const j311 = jobs().find((j) => j.website_item_id === 311)!;
    tasks().push(
      { id: "t-open", account_id: ACC, job_id: j312.id, status: "in_progress" },
      { id: "t-done", account_id: ACC, job_id: j312.id, status: "completed" },
      { id: "t-other", account_id: ACC, job_id: j311.id, status: "todo" },
    );
    const r = await send(example("order_cancelled"));
    expect(r.body).toMatchObject({ details: { jobs_cancelled: 1, tasks_cancelled: 1 } });
    expect(tasks().find((t) => t.id === "t-open")).toMatchObject({ status: "cancelled", cancel_reason: "The job was cancelled" });
    expect(tasks().find((t) => t.id === "t-done")!.status).toBe("completed");
    expect(tasks().find((t) => t.id === "t-other")!.status).toBe("todo");
    expect(db.tables.action_item_events).toEqual([
      expect.objectContaining({ action_item_id: "t-open", event: "cancelled_with_job", actor_id: null }),
    ]);
  });
});

describe("order_placed_unpaid", () => {
  it("is ignored unless BRIDGE_UNPAID_LEADS=true, then creates one follow-up task", async () => {
    expect((await send(example("order_placed_unpaid"))).body).toMatchObject({ result: "ignored" });
    expect(tasks()).toHaveLength(0);

    const e = example("order_placed_unpaid");
    e.event_id = "9a3f0c12-6e4b-4d7a-b1c8-2f5e8d0a7b35";
    const r = await send(e, { ...ENV, BRIDGE_UNPAID_LEADS: "true" });
    expect(r.body).toMatchObject({ result: "processed" });
    expect(tasks()).toEqual([expect.objectContaining({ source: "bridge", title: "Follow up unpaid order #DF-2026-0150" })]);
    expect(jobs()).toHaveLength(0);
  });
});
