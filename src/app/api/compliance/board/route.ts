// One filing, one period: every client and how far they've got
// (docs/work-assignment.md, "Compliance calendar", period board).
//   GET  Team Leaders and owners: ?type_id=&period=  ->
//        { ready, board_ready, type, period, rows: [{ contact, link, task }] }
//   board_ready is false until migration 107 (docs received / filed on / ARN).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingSchema } from "@/lib/compliance/generate";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: Request) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const sp = new URL(req.url).searchParams;
    const typeId = sp.get("type_id") ?? "";
    const period = sp.get("period") ?? "";
    if (!UUID.test(typeId)) return NextResponse.json({ error: "Bad filing" }, { status: 400 });
    if (!period || period.length > 40) return NextResponse.json({ error: "Bad period" }, { status: 400 });

    const { data: type, error: typeErr } = await db
      .from("compliance_types")
      .select("id, name, team, rule, target_days_before")
      .eq("id", typeId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (typeErr) {
      if (isMissingSchema(typeErr)) return NextResponse.json({ ready: false, rows: [] });
      throw typeErr;
    }
    if (!type) return NextResponse.json({ error: "Filing not found" }, { status: 404 });

    // Migration 107 in?
    const probe = await db.from("action_items").select("filed_on").limit(1);
    const boardReady = !probe.error;

    const LINK_FIELDS = "id, contact_id, assignee_id, active, starts_on, contact:contacts(id, name, phone, handled_by), assignee:profiles!client_compliances_assignee_id_fkey(full_name)";
    const links = (fields: string) => db.from("client_compliances").select(fields).eq("account_id", ctx.accountId).eq("compliance_type_id", typeId).limit(5000);
    const [linksFirst, tasksRes] = await Promise.all([
      links(`${LINK_FIELDS}, gstin, business_name`),
      db
        .from("action_items")
        .select("*, assignee:profiles!action_items_assignee_id_fkey(full_name, avatar_url), contact:contacts(id, name)")
        .eq("account_id", ctx.accountId)
        .eq("compliance_type_id", typeId)
        .eq("compliance_period", period)
        .neq("status", "cancelled")
        .limit(5000),
    ]);
    // Before migration 109 there is no GSTIN column.
    const linksRes = linksFirst.error && isMissingSchema(linksFirst.error) ? await links(LINK_FIELDS) : linksFirst;
    if (linksRes.error) throw linksRes.error;
    if (tasksRes.error) throw tasksRes.error;

    // One row per client and GSTIN ('' = the main one).
    type Row = { key: string; contact_id: string; gstin: string; contact: unknown; link: unknown; task: unknown };
    const rows = new Map<string, Row>();
    for (const l of (linksRes.data ?? []) as unknown as { contact_id: string; gstin?: string | null; contact: unknown }[]) {
      const key = `${l.contact_id}|${l.gstin ?? ""}`;
      rows.set(key, { key, contact_id: l.contact_id, gstin: l.gstin ?? "", contact: l.contact, link: l, task: null });
    }
    for (const t of tasksRes.data ?? []) {
      const gstin = (t.compliance_gstin as string | null | undefined) ?? "";
      const key = t.contact_id ? `${t.contact_id}|${gstin}` : `task:${t.id}`;
      const r = rows.get(key);
      if (r) r.task = t;
      else rows.set(key, { key, contact_id: (t.contact_id as string) ?? key, gstin, contact: t.contact, link: null, task: t });
    }
    return NextResponse.json({ ready: true, board_ready: boardReady, type, period, rows: [...rows.values()] }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
