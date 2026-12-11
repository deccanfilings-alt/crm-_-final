import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { jobSyncState, isInStep } from "@/lib/jobs/sync-state";
import { createFakeDb } from "./fake-supabase";

// Contacts: match on the last 10 digits, like the real dedupe.
vi.mock("@/lib/contacts/dedupe", () => {
  const last10 = (p: string) => String(p).replace(/\D/g, "").slice(-10);
  return {
    canonicalPhone: (p: string) => String(p).replace(/\D/g, ""),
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
import type { BridgeContext } from "./handlers";
import { applyImport, fetchWebsiteItems, planImport, reconcile, type WebsiteItem } from "./website-orders";

const ACC = "11111111-1111-4111-8111-111111111111";
const OWNER = "33333333-3333-4333-8333-333333333333";

function item(over: Partial<WebsiteItem> = {}): WebsiteItem {
  return {
    order_id: "DCF-1",
    order_number: "DCF-1",
    item_id: 1,
    service_id: 27,
    service_name: "GST Filing",
    category: "GST",
    amount: "999.00",
    currency: "INR",
    status: "placed",
    status_reason: null,
    payment_status: "paid",
    customer: { name: "TEST – Client", phone: "+91 98765 43210" },
    updated_at: "2026-12-03T10:00:00+05:30",
    ...over,
  };
}

function ctxWith(seed: Record<string, Record<string, unknown>[]> = {}) {
  const db = createFakeDb(seed, { jobs: [["account_id", "website_order_id", "website_item_id"]] });
  const ctx: BridgeContext = { admin: db.client as SupabaseClient, accountId: ACC, ownerUserId: OWNER, unpaidLeadsEnabled: false };
  return { db, ctx };
}

describe("fetchWebsiteItems", () => {
  it("follows has_more / next_offset and drops malformed rows", async () => {
    const pages = [
      { ok: true, items: [item({ item_id: 1 }), { bad: true }], has_more: true, next_offset: 2 },
      { ok: true, items: [item({ item_id: 2 })], has_more: false, next_offset: null },
    ];
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(pages[urls.length - 1]), { status: 200 });
    });
    const out = await fetchWebsiteItems({ baseUrl: "https://w", secret: "k".repeat(32) }, "2026-01-01T00:00:00+05:30", {
      fetchImpl,
    });
    expect(out.ok && out.items.map((i) => i.item_id)).toEqual([1, 2]);
    expect(urls[0]).toContain("updated_since=2026-01-01T00%3A00%3A00%2B05%3A30");
    expect(urls[1]).toContain("offset=2");
  });

  it("reports a website error", async () => {
    const out = await fetchWebsiteItems({ baseUrl: "https://w", secret: "k".repeat(32) }, "x", {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, code: "unauthorized", error: "bad", retryable: false }), { status: 401 }),
    });
    expect(out).toEqual({ ok: false, error: "bad (unauthorized)" });
  });
});

describe("planImport", () => {
  it("imports paid open items, skips unpaid / existing / completed / no phone", () => {
    const items = [
      item({ item_id: 1, status: "placed" }),
      item({ item_id: 2, status: "in_progress" }),
      item({ item_id: 3, status: "rejected", status_reason: "Upload PAN" }),
      item({ item_id: 4, status: "completed" }),
      item({ item_id: 5, payment_status: "pending" }),
      item({ item_id: 6 }),
      item({ item_id: 7, customer: { name: "x", phone: null } }),
      item({ item_id: 1 }), // repeated row
    ];
    const plan = planImport(items, new Set(["DCF-1#6"]));
    expect(plan.rows.map((r) => [r.item.item_id, r.stage, r.reason])).toEqual([
      [1, "new", null],
      [2, "preparing", null],
      [3, "awaiting_client", "Upload PAN"],
    ]);
    expect(plan.counts).toEqual({
      website_items: 8,
      unpaid: 1,
      already_in_crm: 1,
      completed_skipped: 1,
      no_phone: 1,
      to_create: 3,
    });
  });

  it("completed items come in as Closed when asked (11 Dec 2026, was Filed)", () => {
    const plan = planImport([item({ status: "completed" })], new Set(), { includeCompleted: true });
    expect(plan.rows[0].stage).toBe("closed");
  });
});

describe("applyImport", () => {
  it("creates the client and the job, remembering the website status", async () => {
    const { db, ctx } = ctxWith({ contacts: [] });
    const plan = planImport([item({ status: "rejected" })], new Set());
    expect(await applyImport(ctx, plan)).toEqual({ created: 1, errors: 0 });
    expect(db.tables.contacts).toHaveLength(1);
    expect(db.tables.jobs[0]).toMatchObject({
      account_id: ACC,
      stage: "awaiting_client",
      stage_reason: "Action required on the website",
      last_website_status: "rejected",
      website_item_id: 1,
    });
    expect(db.tables.job_events[0]).toMatchObject({ event_type: "created", details: expect.objectContaining({ source: "import" }) });

    // Running it again changes nothing.
    expect(await applyImport(ctx, plan)).toEqual({ created: 0, errors: 0 });
    expect(db.tables.jobs).toHaveLength(1);
  });
});

describe("reconcile", () => {
  const job = (over: Record<string, unknown>) => ({
    id: crypto.randomUUID(),
    account_id: ACC,
    website_order_id: "DCF-1",
    website_item_id: 1,
    stage: "preparing",
    sync_error: null,
    ...over,
  });

  it("flags differences on the job and in one owner task, without changing stages", async () => {
    const { db, ctx } = ctxWith({
      jobs: [
        job({ website_item_id: 1, stage: "preparing" }), // website in_progress: fine
        job({ website_item_id: 2, stage: "preparing" }), // website completed: out of sync
        job({ website_item_id: 3, stage: "filed" }), // website completed: fine (waiting for ack)
      ],
      action_items: [],
      integration_outbox: [],
    });
    const items = [
      item({ item_id: 1, status: "in_progress" }),
      item({ item_id: 2, status: "completed" }),
      item({ item_id: 3, status: "completed" }),
      item({ item_id: 4, status: "placed" }), // no job
      item({ item_id: 5, payment_status: "pending" }), // unpaid: ignored
    ];
    const summary = await reconcile(ctx, items, new Date("2026-12-03T20:30:00Z"));
    expect(summary).toEqual({ checked: 3, out_of_sync: 1, missing_jobs: 1, task: "created" });
    const flagged = db.tables.jobs.find((j) => j.website_item_id === 2)!;
    expect(flagged.stage).toBe("preparing");
    expect(flagged.sync_error).toBe('Out of sync: website shows "completed"');
    expect(db.tables.action_items).toHaveLength(1);
    expect(db.tables.action_items[0]).toMatchObject({ source: "bridge", assignee_id: OWNER, title: "Bridge: 2 website order items out of sync" });

    // Next night: same task updated, not a second one.
    expect((await reconcile(ctx, items)).task).toBe("updated");
    expect(db.tables.action_items).toHaveLength(1);
  });

  it("clears an old out-of-sync flag once the two agree, and skips jobs still sending", async () => {
    const busyId = crypto.randomUUID();
    const { db, ctx } = ctxWith({
      jobs: [
        job({ website_item_id: 1, stage: "preparing", sync_error: 'Out of sync: website shows "placed"' }),
        job({ id: busyId, website_item_id: 2, stage: "review" }),
      ],
      integration_outbox: [{ job_id: busyId, status: "pending" }],
      action_items: [],
    });
    const summary = await reconcile(ctx, [item({ item_id: 1, status: "in_progress" }), item({ item_id: 2, status: "placed" })]);
    expect(summary).toMatchObject({ checked: 1, out_of_sync: 0, task: "none" });
    expect(db.tables.jobs[0].sync_error).toBeNull();
  });
});

describe("sync badge", () => {
  const base = {
    stage: "preparing" as const,
    website_item_id: 1,
    last_website_status: "in_progress",
    last_synced_at: "2026-12-03T10:00:00Z",
    sync_error: null,
  };
  it("shows the right state", () => {
    expect(jobSyncState({ ...base, website_item_id: null })).toBeNull();
    expect(jobSyncState({ ...base, last_synced_at: null })).toBeNull();
    expect(jobSyncState(base)?.label).toBe("Synced");
    expect(jobSyncState({ ...base, stage: "review" })?.label).toBe("Synced");
    expect(jobSyncState({ ...base, stage: "new" })?.label).toBe("Syncing…");
    expect(jobSyncState({ ...base, sync_error: "Retrying: x" })?.label).toBe("Sync failed (retrying)");
    expect(jobSyncState({ ...base, sync_error: "not_found" })?.tone).toBe("error");
  });
  it("says the website has it completed when the job is still open here", () => {
    for (const stage of ["filed", "review", "preparing"] as const) {
      expect(jobSyncState({ ...base, stage, last_website_status: "completed" })).toMatchObject({ tone: "pending", label: "Website: completed" });
    }
    expect(jobSyncState({ ...base, stage: "closed", last_website_status: "completed" })?.label).toBe("Synced");
    expect(jobSyncState({ ...base, stage: "filed", last_website_status: "in_progress" })?.label).toBe("Synced");
  });
  it("isInStep", () => {
    expect(isInStep("filed", "completed")).toBe(true);
    expect(isInStep("closed", "completed")).toBe(true);
    expect(isInStep("cancelled", "placed")).toBe(true);
    expect(isInStep("new", "in_progress")).toBe(false);
  });
});
