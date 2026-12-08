// GET /api/contacts/handler-batches  (Team Leader and up)
// The last 30 bulk "Handled by" actions, newest first, for the Undo list.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";

export async function GET() {
  try {
    const ctx = await requireRole("admin");
    const { data, error } = await ctx.supabase
      .from("contact_handler_batches")
      .select("id, source, label, created_by, created_at, change_count, undone_at, undone_by, undone_count")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) {
      if (["42P01", "PGRST205"].includes(error.code ?? "")) return NextResponse.json({ batches: [], available: false });
      throw error;
    }
    const people = [...new Set((data ?? []).flatMap((b) => [b.created_by, b.undone_by]).filter(Boolean))] as string[];
    const names: Record<string, string> = {};
    if (people.length) {
      const { data: p } = await ctx.supabase.from("profiles").select("user_id, full_name").in("user_id", people);
      for (const r of p ?? []) names[r.user_id] = r.full_name ?? "Unnamed";
    }
    return NextResponse.json({
      available: true,
      batches: (data ?? []).map((b) => ({
        ...b,
        created_by_name: b.created_by ? names[b.created_by] ?? null : null,
        undone_by_name: b.undone_by ? names[b.undone_by] ?? null : null,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
