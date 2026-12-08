// GET /api/contacts/:id/handler-history  (Team Leader and up)
// Every change of this client's "Handled by": when, who, old -> new, how.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/jobs/api";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid client" }, { status: 400 });
    const { data, error } = await ctx.supabase
      .from("contact_handler_changes")
      .select("id, old_handled_by, new_handled_by, changed_by, changed_at, source, batch_id")
      .eq("account_id", ctx.accountId)
      .eq("contact_id", id)
      .order("changed_at", { ascending: false })
      .limit(50);
    if (error) {
      if (["42P01", "PGRST205"].includes(error.code ?? "")) return NextResponse.json({ changes: [], available: false });
      throw error;
    }
    const people = [...new Set((data ?? []).flatMap((c) => [c.old_handled_by, c.new_handled_by, c.changed_by]).filter(Boolean))] as string[];
    const names: Record<string, string> = {};
    if (people.length) {
      const { data: p } = await ctx.supabase.from("profiles").select("user_id, full_name").in("user_id", people);
      for (const r of p ?? []) names[r.user_id] = r.full_name ?? "Unnamed";
    }
    const n = (u: string | null) => (u ? names[u] ?? "Someone who left" : null);
    return NextResponse.json({
      available: true,
      changes: (data ?? []).map((c) => ({ ...c, old_name: n(c.old_handled_by), new_name: n(c.new_handled_by), changed_by_name: n(c.changed_by) })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
