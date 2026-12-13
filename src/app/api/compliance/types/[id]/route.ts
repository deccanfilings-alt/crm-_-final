// PATCH /api/compliance/types/:id   (Team Leaders and owners)
// Change a filing's name, team, rule, days before, priority, notes, or turn it on/off.
// Tasks already made keep their dates; new ones follow the change.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { parseTypeInput } from "@/lib/compliance/input";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const input = parseTypeInput(body, false);
    if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });
    if (!Object.keys(input).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
    const { data, error } = await ctx.supabase
      .from("compliance_types")
      .update({ ...input, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .select("id, code, name, team, rule, target_days_before, priority, active, sort_order, notes, updated_at")
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ type: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
