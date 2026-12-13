// Compliance calendar: the filing types (docs/work-assignment.md, "Compliance calendar").
//   GET   everyone in the account: { ready, types: [...with clients, overrides] }
//   POST  Team Leaders and owners:
//           { seed: true }  load the standard Indian filings (skips ones already there)
//           { name, team, rule, target_days_before, priority, notes }  add one
// Before migration 106 is applied: { ready: false, types: [] }.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { DEFAULT_COMPLIANCE_TYPES } from "@/lib/compliance/defaults";
import { isMissingSchema } from "@/lib/compliance/generate";
import { parseTypeInput } from "@/lib/compliance/input";

const FIELDS = "id, code, name, team, rule, target_days_before, priority, active, sort_order, notes, updated_at";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const db = ctx.supabase;
    const { data: types, error } = await db.from("compliance_types").select(FIELDS).eq("account_id", ctx.accountId).order("sort_order").order("name");
    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ ready: false, types: [] });
      throw error;
    }
    const ids = (types ?? []).map((t) => t.id);
    const [links, overrides] = await Promise.all([
      ids.length ? db.from("client_compliances").select("compliance_type_id").eq("account_id", ctx.accountId).eq("active", true).in("compliance_type_id", ids).limit(20000) : { data: [], error: null },
      ids.length ? db.from("compliance_due_overrides").select("id, compliance_type_id, period_key, due_date, note, created_at").in("compliance_type_id", ids).order("created_at", { ascending: false }).limit(500) : { data: [], error: null },
    ]);
    if (links.error) throw links.error;
    if (overrides.error) throw overrides.error;
    const count = new Map<string, number>();
    for (const l of links.data ?? []) count.set(l.compliance_type_id, (count.get(l.compliance_type_id) ?? 0) + 1);
    return NextResponse.json({
      ready: true,
      types: (types ?? []).map((t) => ({
        ...t,
        clients: count.get(t.id) ?? 0,
        overrides: (overrides.data ?? []).filter((o) => o.compliance_type_id === t.id),
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Bad request" }, { status: 400 });

    if (body.seed === true) {
      const rows = DEFAULT_COMPLIANCE_TYPES.map((t, i) => ({
        account_id: ctx.accountId,
        code: t.code,
        name: t.name,
        team: t.team,
        rule: t.rule,
        target_days_before: t.target_days_before,
        notes: t.notes ?? null,
        sort_order: (i + 1) * 10,
      }));
      const { data, error } = await ctx.supabase.from("compliance_types").upsert(rows, { onConflict: "account_id,code", ignoreDuplicates: true }).select("id");
      if (error) {
        if (isMissingSchema(error)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
        throw error;
      }
      return NextResponse.json({ added: data?.length ?? 0 });
    }

    const input = parseTypeInput(body, true);
    if ("error" in input) return NextResponse.json({ error: input.error }, { status: 400 });
    const code = `CUSTOM_${Date.now().toString(36).toUpperCase()}`.slice(0, 40);
    const { data, error } = await ctx.supabase
      .from("compliance_types")
      .insert({ account_id: ctx.accountId, code, sort_order: 1000, ...input })
      .select(FIELDS)
      .single();
    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
      throw error;
    }
    return NextResponse.json({ type: data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
