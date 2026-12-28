// One client filing (Team Leaders and owners).
//   PATCH   { assignee_id?, active?, starts_on?, notes? }
//   DELETE  removes it; tasks already made stay.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { findClientConflicts, type TypeCode } from "@/lib/compliance/conflict-check";
import { earliestStart } from "@/lib/compliance/conflicts";
import { isDate } from "@/lib/compliance/input";
import { isMissingSchema } from "@/lib/compliance/generate";
import { todayIST } from "@/lib/dates";

const UUID = /^[0-9a-f-]{36}$/i;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("agent");
    const db = supabaseAdmin();
    const { id } = await params;
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const patch: Record<string, unknown> = {};
    if ("assignee_id" in b) {
      if (b.assignee_id !== null && (typeof b.assignee_id !== "string" || !UUID.test(b.assignee_id))) return NextResponse.json({ error: "Bad person" }, { status: 400 });
      if (b.assignee_id) {
        const { data: member } = await db.from("profiles").select("user_id").eq("user_id", b.assignee_id).eq("account_id", ctx.accountId).maybeSingle();
        if (!member) return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
      }
      patch.assignee_id = b.assignee_id;
    }
    if ("active" in b) {
      if (typeof b.active !== "boolean") return NextResponse.json({ error: "Bad on/off value" }, { status: 400 });
      patch.active = b.active;
    }
    if ("starts_on" in b) {
      if (!isDate(b.starts_on)) return NextResponse.json({ error: "Bad start date" }, { status: 400 });
      if (b.starts_on < earliestStart(todayIST())) return NextResponse.json({ error: "The start date can be at most a year back" }, { status: 400 });
      patch.starts_on = b.starts_on;
    }
    if ("notes" in b) {
      const notes = typeof b.notes === "string" ? b.notes.trim() : "";
      if (notes.length > 500) return NextResponse.json({ error: "Notes are too long" }, { status: 400 });
      patch.notes = notes || null;
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });

    // Switching a filing back on: it mustn't clash with the client's other
    // active filings (monthly vs quarterly GST, src/lib/compliance/conflicts.ts).
    if (patch.active === true) {
      const one = (fields: string) => db.from("client_compliances").select(fields).eq("id", id).eq("account_id", ctx.accountId).maybeSingle();
      let res = await one("id, contact_id, gstin, type:compliance_types(id, code, name)");
      // Before migration 109 there is no GSTIN column.
      if (res.error && isMissingSchema(res.error)) res = await one("id, contact_id, type:compliance_types(id, code, name)");
      if (res.error) throw res.error;
      const link = res.data as unknown as { id: string; contact_id: string; gstin?: string | null; type: TypeCode | null } | null;
      if (!link) return NextResponse.json({ error: "Not found" }, { status: 404 });
      const type = link.type;
      if (type) {
        const clash = await findClientConflicts(db, ctx.accountId, [link.contact_id], [type], link.id, link.gstin ?? "");
        if (clash) return NextResponse.json({ error: clash.replace("Nothing was added.", "It stays paused.") }, { status: 409 });
      }
    }
    const { data, error } = await db
      .from("client_compliances")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("agent");
    const db = supabaseAdmin();
    const { id } = await params;
    const { data, error } = await db.from("client_compliances").delete().eq("id", id).eq("account_id", ctx.accountId).select("id").maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
