// PATCH /api/contacts/:id/handled-by  { user_id: <member> | null }  (Team Member and up)
// Sets who handles the client: their new work (website orders, recurring
// tasks) goes to that person. null = nobody (back to the front office).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/jobs/api";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid client" }, { status: 400 });
    const body = (await request.json().catch(() => null)) as { user_id?: unknown } | null;
    const userId = body?.user_id === null || body?.user_id === "" ? null : body?.user_id;
    if (userId !== null && (typeof userId !== "string" || !UUID_RE.test(userId))) {
      return NextResponse.json({ error: "Invalid person" }, { status: 400 });
    }
    if (userId) {
      const { data: member } = await ctx.supabase
        .from("profiles")
        .select("user_id")
        .eq("user_id", userId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!member) return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from("contacts")
      .update({ handled_by: userId, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .select("id, handled_by");
    if (error) {
      if (["42703", "PGRST204"].includes(error.code ?? "")) {
        return NextResponse.json({ error: "Handled by isn't set up yet (migration 092)." }, { status: 503 });
      }
      console.error("[contacts] handled-by:", error.message);
      return NextResponse.json({ error: "Could not save" }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: "Client not found" }, { status: 404 });
    return NextResponse.json({ contact: data[0] });
  } catch (err) {
    return toErrorResponse(err);
  }
}
