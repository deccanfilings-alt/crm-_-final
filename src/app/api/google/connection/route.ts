// GET    /api/google/connection  my Google connection (owners / TLs: who has connected)
// DELETE /api/google/connection  disconnect mine (Google access is revoked; files stay in Drive)
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { isGoogleSchemaMissing } from "@/lib/google/connection";
import { revokeToken } from "@/lib/google/oauth";
import { configFor, googleCrypto } from "@/lib/google/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const cfg = await configFor(ctx.accountId);
    const configured = cfg.configured;
    const { data, error } = await ctx.supabase
      .from("google_connections")
      .select("user_id, google_email, status, last_error, last_used_at, created_at")
      .eq("account_id", ctx.accountId);
    if (error) {
      if (isGoogleSchemaMissing(error)) return NextResponse.json({ configured, ready: false, mine: null, team: [], canSetup: hasMinRole(ctx.role, "admin") });
      return NextResponse.json({ error: "Couldn't load the Google connection" }, { status: 500 });
    }
    const rows = data ?? [];
    const mine = rows.find((r) => r.user_id === ctx.userId) ?? null;
    let team: { name: string | null; google_email: string; status: string }[] = [];
    if (hasMinRole(ctx.role, "admin")) {
      const others = rows.filter((r) => r.user_id !== ctx.userId);
      const ids = others.map((r) => r.user_id as string);
      const { data: people } = ids.length
        ? await ctx.supabase.from("profiles").select("user_id, full_name").in("user_id", ids)
        : { data: [] as { user_id: string; full_name: string }[] };
      const names = new Map((people ?? []).map((p) => [p.user_id as string, p.full_name as string]));
      team = others.map((r) => ({ name: names.get(r.user_id as string) ?? null, google_email: r.google_email as string, status: r.status as string }));
    }
    return NextResponse.json({ configured, ready: true, mine, team, canSetup: hasMinRole(ctx.role, "admin") });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole("viewer");
    const admin = supabaseAdmin();
    const { data: row } = await admin.from("google_connections").select("id, refresh_token_enc").eq("user_id", ctx.userId).maybeSingle();
    if (!row) return NextResponse.json({ ok: true });
    try {
      await revokeToken(googleCrypto.decrypt(row.refresh_token_enc as string));
    } catch {
      /* still delete it here */
    }
    const { error } = await admin.from("google_connections").delete().eq("id", row.id);
    if (error) return NextResponse.json({ error: "Couldn't disconnect Google" }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
