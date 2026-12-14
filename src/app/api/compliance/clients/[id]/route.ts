// One client filing (Team Leaders and owners).
//   PATCH   { assignee_id?, active?, starts_on?, notes? }
//   DELETE  removes it; tasks already made stay.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isDate } from "@/lib/compliance/input";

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
      patch.starts_on = b.starts_on;
    }
    if ("notes" in b) {
      const notes = typeof b.notes === "string" ? b.notes.trim() : "";
      if (notes.length > 500) return NextResponse.json({ error: "Notes are too long" }, { status: 400 });
      patch.notes = notes || null;
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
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
