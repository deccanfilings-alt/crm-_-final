// GET /api/notifications/preferences   my alert settings (defaults if none saved)
// PUT /api/notifications/preferences   { client_my_chats?, client_my_clients?, client_unassigned?,
//                                        team_chat?, tasks?, sound?, quiet_from?, quiet_to? }
// Rules and meaning: src/lib/notifications/preferences.ts, docs/notifications.md.
// Stored in notification_preferences (migration 103); before it exists, GET
// gives the defaults with saved: false and PUT says the migration is needed.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { DEFAULT_PREFERENCES, fromRow, parsePreferences } from "@/lib/notifications/preferences";

const missingTable = (code?: string) => ["42P01", "PGRST205"].includes(code ?? "");

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const { data, error } = await ctx.supabase
      .from("notification_preferences")
      .select("*")
      .eq("user_id", ctx.userId)
      .maybeSingle();
    if (error) {
      if (missingTable(error.code)) return NextResponse.json({ preferences: DEFAULT_PREFERENCES, saved: false, ready: false });
      console.error("[alerts] settings not loaded:", error.message);
      return NextResponse.json({ error: "Could not load your alert settings" }, { status: 500 });
    }
    return NextResponse.json({ preferences: fromRow(data), saved: !!data, ready: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const parsed = parsePreferences(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { data, error } = await ctx.supabase
      .from("notification_preferences")
      .upsert(
        { user_id: ctx.userId, account_id: ctx.accountId, ...parsed.value, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      )
      .select("*")
      .single();
    if (error) {
      if (missingTable(error.code)) {
        return NextResponse.json({ error: "Alert settings aren't set up yet (migration 103)." }, { status: 503 });
      }
      console.error("[alerts] settings not saved:", error.message);
      return NextResponse.json({ error: "Could not save your alert settings" }, { status: 500 });
    }
    return NextResponse.json({ preferences: fromRow(data), saved: true, ready: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
