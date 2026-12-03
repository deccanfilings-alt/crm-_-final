import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { recordEarlyStatus, applyEarlyStatuses, finalStatus, keepEarlyStatus, BACKLOG_TTL_MS } from "@/lib/whatsapp/status-backlog";

const ACC = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "a0000000-0000-4000-8000-0000000000a1";
const PNID = "1176074405588809";
const ENV = { BRIDGE_ACCOUNT_ID: ACC };

const doc = readFileSync(join(process.cwd(), "docs/bridge-events.md"), "utf8");
const section4 = doc.slice(doc.indexOf("## 4. Event types"), doc.indexOf("## 5."));
const examples = [...section4.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
const example = (): ReturnType<typeof JSON.parse> => structuredClone(examples.find((e) => e.event_type === "whatsapp_sent"));
const WAMID = example().message.wa_message_id as string;

let db: FakeDb;
let fetchSpy: ReturnType<typeof vi.fn>;
const send = (body: unknown) => processBridgeEvent(db.client as SupabaseClient, body, ENV);
const messages = () => (db.tables.messages ?? []) as Array<Record<string, unknown>>;
const convs = () => (db.tables.conversations ?? []) as Array<Record<string, unknown>>;
const withId = (e: ReturnType<typeof JSON.parse>, id: string) => ({ ...e, event_id: id });

beforeEach(() => {
  db = createFakeDb(
    {
      accounts: [{ id: ACC, owner_user_id: OWNER }],
      whatsapp_config: [{ account_id: ACC, phone_number_id: PNID }],
      contacts: [],
      conversations: [],
      messages: [],
      message_templates: [],
      integration_inbox_events: [],
      whatsapp_status_backlog: [],
    },
    { integration_inbox_events: [["event_id"]], whatsapp_status_backlog: [["message_id", "status"]] },
  );
  // Nothing may be sent to Meta (or anywhere).
  fetchSpy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("whatsapp_sent: the copy", () => {
  it("creates the client and a closed chat, and adds one outbound 'Website' message", async () => {
    const r = await send(example());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, result: "processed" });

    expect(db.tables.contacts).toHaveLength(1);
    expect(db.tables.contacts[0]).toMatchObject({ name: "Priya Sharma", phone: "919876543210", account_id: ACC });

    expect(convs()).toHaveLength(1);
    expect(convs()[0]).toMatchObject({ account_id: ACC, channel: "whatsapp", status: "closed" });
    expect(convs()[0].unread_count ?? 0).toBe(0);

    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toMatchObject({
      conversation_id: convs()[0].id,
      sender_type: "bot",
      sender_id: null,
      content_type: "template",
      template_name: "order_status_update",
      message_id: WAMID,
      status: "sent",
      origin: "website",
      website_order_id: "DF-2026-0142",
      created_at: new Date("2026-12-04T10:15:02+05:30").toISOString(),
      // No synced template: the website's summary.
      content_text: "Order DF-2026-0142: GST Registration is now In progress",
    });
  });

  it("uses an existing client and chat, without touching unread, assignment or status", async () => {
    db.tables.contacts.push({ id: "c1", account_id: ACC, name: "Priya S", phone: "+91 98765 43210" });
    db.tables.conversations.push({
      id: "v1",
      account_id: ACC,
      contact_id: "c1",
      channel: "whatsapp",
      status: "open",
      unread_count: 3,
      assigned_to: "agent-1",
      last_message_at: "2026-12-04T04:00:00.000Z",
      last_message_text: "Thanks",
    });
    const r = await send(example());
    expect(r.body).toMatchObject({ result: "processed", details: { contact_id: "c1", conversation_id: "v1", conversation_created: false } });
    expect(db.tables.contacts).toHaveLength(1);
    expect(db.tables.contacts[0].name).toBe("Priya S");
    expect(convs()).toHaveLength(1);
    expect(convs()[0]).toMatchObject({
      status: "open",
      unread_count: 3,
      assigned_to: "agent-1",
      last_message_text: "Order DF-2026-0142: GST Registration is now In progress",
      last_message_at: new Date("2026-12-04T10:15:02+05:30").toISOString(),
    });
  });

  it("doesn't let an older copy replace a newer preview", async () => {
    db.tables.contacts.push({ id: "c1", account_id: ACC, name: "Priya", phone: "919876543210" });
    db.tables.conversations.push({
      id: "v1", account_id: ACC, contact_id: "c1", channel: "whatsapp", status: "open",
      last_message_at: "2026-12-05T00:00:00.000Z", last_message_text: "Newer",
    });
    await send(example());
    expect(convs()[0].last_message_text).toBe("Newer");
    expect(messages()).toHaveLength(1);
  });

  it("works without an order", async () => {
    const e = example();
    delete e.order_id;
    const r = await send(e);
    expect(r.body).toMatchObject({ result: "processed" });
    expect(messages()[0].website_order_id).toBeNull();
    expect(db.tables.integration_inbox_events[0]).toMatchObject({ event_type: "whatsapp_sent", order_id: null, status: "processed" });
  });

  it("renders the approved template with the params when the CRM has it", async () => {
    db.tables.message_templates.push(
      { account_id: ACC, name: "order_status_update", language: "en", status: "Approved", body_text: "Hi {{1}}, your {{2}} is now {{3}}." },
      { account_id: ACC, name: "order_status_update", language: "hi", status: "Approved", body_text: "नमस्ते {{1}}" },
    );
    await send(example());
    expect(messages()[0].content_text).toBe("Hi Priya, your GST Registration is now In progress.");
  });

  it("falls back to the summary for an unapproved template or missing params", async () => {
    db.tables.message_templates.push({ account_id: ACC, name: "order_status_update", language: "en", status: "Pending", body_text: "Hi {{1}}" });
    await send(example());
    expect(messages()[0].content_text).toBe("Order DF-2026-0142: GST Registration is now In progress");

    db.tables.message_templates = [{ account_id: ACC, name: "order_status_update", language: "en", status: "Approved", body_text: "Hi {{1}} {{4}}" }];
    const e = withId(example(), "6d2c8e71-3b9a-4f0e-9c4d-8a1b7e6f2d91");
    e.message.wa_message_id = "wamid.second";
    await send(e);
    expect(messages()[1].content_text).toBe("Order DF-2026-0142: GST Registration is now In progress");
  });

  it("answers duplicate for a wa_message_id the CRM already has (and adds nothing)", async () => {
    await send(example());
    const again = await send(withId(example(), "6d2c8e71-3b9a-4f0e-9c4d-8a1b7e6f2d91"));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ok: true, result: "duplicate" });
    expect(messages()).toHaveLength(1);
    // The inbox has no "duplicate" status: recorded as ignored.
    expect(db.tables.integration_inbox_events[1]).toMatchObject({ status: "ignored" });

    // Same event_id again: the inbox's own duplicate.
    const replay = await send(example());
    expect(replay.body).toMatchObject({ result: "duplicate" });
    expect(messages()).toHaveLength(1);
  });

  it("is ignored when WhatsApp isn't connected, or the website used another number", async () => {
    db.tables.whatsapp_config = [];
    expect((await send(example())).body).toMatchObject({ result: "ignored" });

    db.tables.whatsapp_config = [{ account_id: ACC, phone_number_id: "999" }];
    expect((await send(withId(example(), "6d2c8e71-3b9a-4f0e-9c4d-8a1b7e6f2d91"))).body).toMatchObject({ result: "ignored" });
    expect(messages()).toHaveLength(0);
    expect(db.tables.contacts).toHaveLength(0);
  });

  it("still stores the copy (without the label) before migration 086", async () => {
    const real = db.client as { from: (t: string) => Record<string, unknown> };
    const from = real.from;
    // messages rejects the two new columns, like PostgREST before 086.
    (db.client as { from: unknown }).from = (t: string) => {
      const b = from(t);
      if (t !== "messages") return b;
      const insert = b.insert as (p: Record<string, unknown>) => unknown;
      b.insert = (p: Record<string, unknown>) => {
        if ("origin" in p) {
          const fail = { select: () => fail, single: async () => ({ data: null, error: { code: "PGRST204", message: "Could not find the 'origin' column of 'messages' in the schema cache" } }) };
          return fail;
        }
        return insert(p);
      };
      return b;
    };
    db.missing.add("whatsapp_status_backlog");
    const r = await send(example());
    expect(r.body).toMatchObject({ result: "processed" });
    expect(messages()).toHaveLength(1);
    expect(messages()[0].origin).toBeUndefined();
  });
});

describe("statuses that arrive before the copy", () => {
  const admin = () => db.client as SupabaseClient;
  const early = (status: string, at = "2026-12-04T04:45:10.000Z", extra: Record<string, unknown> = {}) =>
    recordEarlyStatus(admin(), { message_id: WAMID, phone_number_id: PNID, status, error_details: null, status_at: at, ...extra });

  it("sent, delivered and read first, copy second: the copy ends on read", async () => {
    await early("sent");
    await early("delivered");
    await early("read");
    expect(db.tables.whatsapp_status_backlog).toHaveLength(3);

    const r = await send(example());
    expect(r.body).toMatchObject({ result: "processed", details: { early_status: "read" } });
    expect(messages()[0].status).toBe("read");
    expect(db.tables.whatsapp_status_backlog).toHaveLength(0);
  });

  it("a repeated status is kept once", async () => {
    await early("delivered");
    await early("delivered");
    expect(db.tables.whatsapp_status_backlog).toHaveLength(1);
  });

  it("failed is applied with its error, but not after delivered", async () => {
    await early("failed", undefined, { error_details: { code: 131026, title: "Message undeliverable" } });
    await send(example());
    expect(messages()[0]).toMatchObject({ status: "failed", error_details: { code: 131026 } });

    expect(finalStatus([
      { status: "delivered", error_details: null, status_at: "" },
      { status: "failed", error_details: null, status_at: "" },
    ])?.status).toBe("delivered");
  });

  it("drops statuses older than 48 hours", async () => {
    const now = new Date("2026-12-04T05:00:00.000Z");
    db.tables.whatsapp_status_backlog.push({
      message_id: "wamid.old", status: "read", status_at: "x",
      received_at: new Date(now.getTime() - BACKLOG_TTL_MS - 1000).toISOString(),
    });
    await recordEarlyStatus(admin(), { message_id: "wamid.new", phone_number_id: PNID, status: "sent", error_details: null, status_at: "x" }, now);
    expect(db.tables.whatsapp_status_backlog.map((r) => r.message_id)).toEqual(["wamid.new"]);
  });

  it("a status that arrives just after the copy's own check is still applied", async () => {
    await send(example()); // copy in, backlog empty
    await keepEarlyStatus(admin(), { message_id: WAMID, phone_number_id: PNID, status: "delivered", error_details: null, status_at: "x" });
    expect(messages()[0].status).toBe("delivered");
    expect(db.tables.whatsapp_status_backlog).toHaveLength(0);
  });

  it("a status for a message nobody has stays kept", async () => {
    await keepEarlyStatus(admin(), { message_id: "wamid.unknown", phone_number_id: PNID, status: "read", error_details: null, status_at: "x" });
    expect(db.tables.whatsapp_status_backlog).toHaveLength(1);
    expect(messages()).toHaveLength(0);
  });

  it("does nothing when there is nothing kept", async () => {
    await send(example());
    expect(messages()[0].status).toBe("sent");
    expect(await applyEarlyStatuses(admin(), "wamid.none")).toBeNull();
  });
});
