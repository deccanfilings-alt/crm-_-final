// POST /api/contacts/bulk-handled-by  (Team Leader and up)
//
//   { filters: { source?, tag_id?, active_within_months?, inactive_for_months?, handled: "empty"|"set"|"any" },
//     ids?: [contact ids]            only these (the ticked rows), still filtered
//     mode: "set" | "suggested",     a chosen person, or each client's suggested handler
//     handler_id?: uuid,             for "set"
//     replace_existing?: boolean,    default false: clients with a handler are skipped
//     apply?: boolean, expected?: n  apply only if the preview still changes n clients }
//
// Without apply: a preview { matching, will_change, skipped, by_person, sample }.
// With apply: one undoable batch (migration 093) -> { batch_id, changed }.
// "Chatted" = the client wrote to us (last_customer_message_at); "bought" =
// a job or an invoice. Suggested handler = the person on their most recent
// job or chat, if still in the team.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  MAX_BULK,
  countByPerson,
  matchesActivity,
  matchesBasic,
  parseFilters,
  planBulk,
  summarizeHistory,
  type BulkFilters,
  type ClientRow,
  type HistoryEvent,
} from "@/lib/contacts/bulk-handler";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 1000;

type Admin = ReturnType<typeof supabaseAdmin>;
type PgErr = { code?: string; message?: string } | null;

/** Every row of a query, 1000 at a time. */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PgErr }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message ?? "query failed"), { code: error.code });
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

async function loadClients(db: Admin, accountId: string, ids: string[] | null): Promise<ClientRow[]> {
  const cols = "id, name, handled_by, source";
  if (!ids) {
    return all<ClientRow>((a, b) => db.from("contacts").select(cols).eq("account_id", accountId).order("id").range(a, b));
  }
  const out: ClientRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("contacts").select(cols).eq("account_id", accountId).in("id", ids.slice(i, i + 200));
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    out.push(...((data ?? []) as ClientRow[]));
  }
  return out;
}

async function loadHistory(db: Admin, accountId: string): Promise<HistoryEvent[]> {
  const events: HistoryEvent[] = [];
  type Conv = { contact_id: string; assigned_agent_id: string | null; last_customer_message_at?: string | null; last_message_at?: string | null };
  let convs: Conv[];
  try {
    convs = await all<Conv>((a, b) =>
      db.from("conversations").select("contact_id, assigned_agent_id, last_customer_message_at").eq("account_id", accountId).order("id").range(a, b),
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "42703") throw e;
    convs = await all<Conv>((a, b) =>
      db.from("conversations").select("contact_id, assigned_agent_id, last_message_at").eq("account_id", accountId).order("id").range(a, b),
    );
  }
  for (const c of convs) {
    const at = c.last_customer_message_at ?? c.last_message_at;
    if (c.contact_id && at) events.push({ contactId: c.contact_id, at, kind: "chat", userId: c.assigned_agent_id });
  }
  const jobs = await all<{ contact_id: string | null; assignee_id: string | null; created_at: string }>((a, b) =>
    db.from("jobs").select("contact_id, assignee_id, created_at").eq("account_id", accountId).not("contact_id", "is", null).order("id").range(a, b),
  );
  for (const j of jobs) if (j.contact_id) events.push({ contactId: j.contact_id, at: j.created_at, kind: "job", userId: j.assignee_id });
  const invoices = await all<{ contact_id: string | null; issue_date: string; status: string }>((a, b) =>
    db.from("invoices").select("contact_id, issue_date, status").eq("account_id", accountId).not("contact_id", "is", null).order("id").range(a, b),
  );
  for (const i of invoices) {
    if (i.contact_id && i.status !== "cancelled" && i.status !== "draft") {
      events.push({ contactId: i.contact_id, at: `${i.issue_date}T12:00:00Z`, kind: "invoice", userId: null });
    }
  }
  return events;
}

async function tagged(db: Admin, accountId: string, tagId: string): Promise<Set<string> | null> {
  const { data: tag } = await db.from("tags").select("id").eq("id", tagId).eq("account_id", accountId).maybeSingle();
  if (!tag) return null;
  const rows = await all<{ contact_id: string }>((a, b) => db.from("contact_tags").select("contact_id").eq("tag_id", tagId).order("id").range(a, b));
  return new Set(rows.map((r) => r.contact_id));
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const rl = checkRateLimit(`bulk-handled-by:${ctx.userId}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!rl.success) return rateLimitResponse(rl);

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Send JSON" }, { status: 400 });
    const filters = parseFilters(body.filters);
    if (!filters) return NextResponse.json({ error: "Those filters aren't valid" }, { status: 400 });
    const mode = body.mode === "suggested" ? "suggested" : body.mode === "set" ? "set" : null;
    if (!mode) return NextResponse.json({ error: "Choose a person or the suggested handlers" }, { status: 400 });
    const handlerId = typeof body.handler_id === "string" ? body.handler_id : undefined;
    if (mode === "set" && (!handlerId || !UUID_RE.test(handlerId))) {
      return NextResponse.json({ error: "Choose who should handle these clients" }, { status: 400 });
    }
    let ids: string[] | null = null;
    if (body.ids !== undefined && body.ids !== null) {
      if (!Array.isArray(body.ids) || body.ids.length > MAX_BULK || body.ids.some((i) => typeof i !== "string" || !UUID_RE.test(i))) {
        return NextResponse.json({ error: "Invalid selection" }, { status: 400 });
      }
      ids = [...new Set(body.ids as string[])];
    }
    const replaceExisting = body.replace_existing === true;

    const db = supabaseAdmin();
    const { data: memberRows, error: mErr } = await db.from("profiles").select("user_id, full_name").eq("account_id", ctx.accountId);
    if (mErr) throw mErr;
    const names = new Map((memberRows ?? []).map((m: { user_id: string; full_name: string | null }) => [m.user_id, m.full_name || "Unnamed"]));
    if (mode === "set" && !names.has(handlerId!)) {
      return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
    }

    let clients: ClientRow[];
    try {
      clients = (await loadClients(db, ctx.accountId, ids)).filter((c) => matchesBasic(c, filters));
    } catch (e) {
      if (["42703", "PGRST204"].includes((e as { code?: string }).code ?? "")) {
        return NextResponse.json({ error: "Handled by isn't set up yet (migration 092)." }, { status: 503 });
      }
      throw e;
    }
    if (filters.tagId) {
      const inTag = await tagged(db, ctx.accountId, filters.tagId);
      if (!inTag) return NextResponse.json({ error: "Unknown tag" }, { status: 400 });
      clients = clients.filter((c) => inTag.has(c.id));
    }
    const needHistory = mode === "suggested" || !!filters.activeWithinMonths || !!filters.inactiveForMonths;
    const history = needHistory ? summarizeHistory(await loadHistory(db, ctx.accountId), new Set(names.keys())) : new Map();
    const now = Date.now();
    if (filters.activeWithinMonths || filters.inactiveForMonths) {
      clients = clients.filter((c) => matchesActivity(history.get(c.id)?.lastActivity, filters, now));
    }

    const plan = planBulk(clients, { mode, handlerId, replaceExisting, history });
    if (plan.changes.length > MAX_BULK) {
      return NextResponse.json({ error: `That's ${plan.changes.length} clients; narrow the filters to at most ${MAX_BULK}.` }, { status: 413 });
    }
    const name = (id: string | null) => (id ? names.get(id) ?? "Someone who left" : null);
    const preview = {
      matching: plan.matching,
      will_change: plan.changes.length,
      skipped: plan.skipped,
      by_person: countByPerson(plan.changes).map((p) => ({ ...p, name: name(p.user_id) })),
      sample: plan.changes.slice(0, 25).map((c) => ({ id: c.contact_id, name: c.name, from: name(c.from), to: name(c.to), why: c.why ?? null })),
    };

    if (body.apply !== true) return NextResponse.json(preview);

    if (body.expected !== plan.changes.length) {
      return NextResponse.json({ error: "The numbers changed since the preview. Check them and confirm again.", preview }, { status: 409 });
    }
    if (plan.changes.length === 0) return NextResponse.json({ batch_id: null, changed: 0 });

    const label =
      mode === "set" ? `Set Handled by = ${name(handlerId!)} for ${plan.changes.length} clients` : `Suggested handlers for ${plan.changes.length} clients`;
    const { data, error } = await db.rpc("apply_contact_handler_batch", {
      p_account: ctx.accountId,
      p_actor: ctx.userId,
      p_source: mode === "set" ? "bulk" : "suggested",
      p_label: label,
      p_filters: { ...describe(filters), ids: ids ? ids.length : null, mode, replace_existing: replaceExisting },
      p_changes: plan.changes.map((c) => ({ contact_id: c.contact_id, from: c.from, to: c.to })),
    });
    if (error) {
      if (["PGRST202", "42883", "42P01", "PGRST205"].includes(error.code ?? "")) {
        return NextResponse.json({ error: "Bulk changes aren't set up yet (migration 093)." }, { status: 503 });
      }
      throw error;
    }
    return NextResponse.json(data as { batch_id: string; changed: number });
  } catch (err) {
    return toErrorResponse(err);
  }
}

function describe(f: BulkFilters) {
  return {
    source: f.source ?? null,
    tag_id: f.tagId ?? null,
    active_within_months: f.activeWithinMonths ?? null,
    inactive_for_months: f.inactiveForMonths ?? null,
    handled: f.handled,
  };
}
