// Government extensions for one filing (Team Leaders and owners).
//   POST    { period_key, due_date, note? }  that period's legal date moves; every
//           open task for it moves too (target date recalculated), with the
//           reason "Govt extension" in the task's history.
//   DELETE  ?period_key=...  back to the normal date (open tasks move back).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse, type AccountContext } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isDate } from "@/lib/compliance/input";
import { addDays, formatDue, occurrencesBetween, parseRule, targetDate } from "@/lib/compliance/schedule";
import { logTaskEvents } from "@/lib/tasks/events";

type Type = { id: string; name: string; rule: unknown; target_days_before: number };

async function loadType(ctx: AccountContext, id: string): Promise<Type | null> {
  const { data, error } = await ctx.supabase.from("compliance_types").select("id, name, rule, target_days_before").eq("id", id).eq("account_id", ctx.accountId).maybeSingle();
  if (error) throw error;
  return data;
}

/** The period's normal legal date, or null if the rule has no such period. */
function normalDue(type: Type, periodKey: string): { due: string; label: string } | null {
  const rule = parseRule(type.rule);
  if ("error" in rule) return null;
  const year = Number(periodKey.replace(/^FY/, "").slice(0, 4));
  if (!year) return null;
  const occ = occurrencesBetween(rule, `${year - 1}-01-01`, `${year + 4}-12-31`).find((o) => o.key === periodKey);
  return occ ? { due: occ.due, label: occ.label } : null;
}

/** Moves the period's open tasks to `due`. Returns how many moved. */
async function moveOpenTasks(ctx: AccountContext, type: Type, periodKey: string, due: string, note: string): Promise<number> {
  const { data: tasks, error } = await ctx.supabase
    .from("action_items")
    .select("id, target_date, legal_due_date")
    .eq("account_id", ctx.accountId)
    .eq("compliance_type_id", type.id)
    .eq("compliance_period", periodKey)
    .not("status", "in", '("completed","cancelled")')
    .limit(5000);
  if (error) throw error;
  const today = todayIST();
  const target = targetDate(due, type.target_days_before, today);
  const moved: { id: string; from: string }[] = [];
  for (const t of tasks ?? []) {
    if (t.legal_due_date === due) continue;
    const { error: upErr } = await ctx.supabase.from("action_items").update({ legal_due_date: due, target_date: target }).eq("id", t.id);
    if (upErr) throw upErr;
    moved.push({ id: t.id, from: t.legal_due_date ?? t.target_date });
  }
  await logTaskEvents(
    supabaseAdmin(),
    moved.map((m) => ({
      action_item_id: m.id,
      account_id: ctx.accountId,
      actor_id: ctx.userId,
      event: "due_reason" as const,
      from_value: "govt_extension",
      to_value: `Legal due ${formatDue(m.from)} → ${formatDue(due)}${note ? `: ${note}` : ""}`,
    })),
  );
  return moved.length;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const periodKey = typeof body?.period_key === "string" ? body.period_key : "";
    const due = body?.due_date;
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 200) : "";
    if (!isDate(due)) return NextResponse.json({ error: "Pick the new date" }, { status: 400 });
    const type = await loadType(ctx, id);
    if (!type) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const normal = normalDue(type, periodKey);
    if (!normal) return NextResponse.json({ error: "Unknown period for this filing" }, { status: 400 });
    if (due < addDays(normal.due, -60) || due > addDays(normal.due, 400)) {
      return NextResponse.json({ error: "That date is too far from the normal due date" }, { status: 400 });
    }

    if (due === normal.due) {
      await ctx.supabase.from("compliance_due_overrides").delete().eq("compliance_type_id", type.id).eq("period_key", periodKey);
    } else {
      const { error } = await ctx.supabase
        .from("compliance_due_overrides")
        .upsert({ account_id: ctx.accountId, compliance_type_id: type.id, period_key: periodKey, due_date: due, note: note || null, created_by: ctx.userId }, { onConflict: "compliance_type_id,period_key" });
      if (error) throw error;
    }
    const moved = await moveOpenTasks(ctx, type, periodKey, due, note);
    return NextResponse.json({ period: normal.label, due_date: due, moved });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    const periodKey = new URL(req.url).searchParams.get("period_key") ?? "";
    const type = await loadType(ctx, id);
    if (!type) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const normal = normalDue(type, periodKey);
    if (!normal) return NextResponse.json({ error: "Unknown period for this filing" }, { status: 400 });
    const { error } = await ctx.supabase.from("compliance_due_overrides").delete().eq("compliance_type_id", type.id).eq("period_key", periodKey);
    if (error) throw error;
    const moved = await moveOpenTasks(ctx, type, periodKey, normal.due, "extension removed");
    return NextResponse.json({ period: normal.label, due_date: normal.due, moved });
  } catch (err) {
    return toErrorResponse(err);
  }
}
