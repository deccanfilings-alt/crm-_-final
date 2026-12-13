// Which filings each client has (docs/work-assignment.md, "Compliance calendar").
//   GET   everyone: ?contact_id=  one client's filings; ?type_id= one filing's clients;
//         neither: all (up to 5000). -> { ready, rows: [...] }
//   POST  Team Leaders and owners: { contact_id, type_ids: [...], assignee_id?, starts_on? }
//         adds the filings (ones the client already has are left as they are),
//         then makes that client's due tasks straight away.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingSchema, runComplianceTasks } from "@/lib/compliance/generate";
import { isDate } from "@/lib/compliance/input";

const UUID = /^[0-9a-f-]{36}$/i;
const FIELDS =
  "id, contact_id, compliance_type_id, assignee_id, starts_on, active, notes, created_at, contact:contacts(id, name, phone, handled_by), type:compliance_types(id, name, team), assignee:profiles!client_compliances_assignee_id_fkey(full_name)";

export async function GET(req: Request) {
  try {
    const ctx = await requireRole("viewer");
    const sp = new URL(req.url).searchParams;
    const contactId = sp.get("contact_id");
    const typeId = sp.get("type_id");
    let q = ctx.supabase.from("client_compliances").select(FIELDS).eq("account_id", ctx.accountId);
    if (contactId) {
      if (!UUID.test(contactId)) return NextResponse.json({ error: "Bad client" }, { status: 400 });
      q = q.eq("contact_id", contactId);
    }
    if (typeId) {
      if (!UUID.test(typeId)) return NextResponse.json({ error: "Bad filing" }, { status: 400 });
      q = q.eq("compliance_type_id", typeId);
    }
    const { data, error } = await q.order("created_at", { ascending: false }).limit(5000);
    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ ready: false, rows: [] });
      throw error;
    }
    return NextResponse.json({ ready: true, rows: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const contactId = typeof body?.contact_id === "string" ? body.contact_id : "";
    const typeIds = Array.isArray(body?.type_ids) ? body.type_ids.filter((x): x is string => typeof x === "string" && UUID.test(x)) : [];
    const assignee = body?.assignee_id;
    const startsOn = body?.starts_on ?? todayIST();
    if (!UUID.test(contactId)) return NextResponse.json({ error: "Pick a client" }, { status: 400 });
    if (!typeIds.length || typeIds.length > 50) return NextResponse.json({ error: "Pick at least one filing" }, { status: 400 });
    if (assignee !== undefined && assignee !== null && (typeof assignee !== "string" || !UUID.test(assignee))) {
      return NextResponse.json({ error: "Bad person" }, { status: 400 });
    }
    if (!isDate(startsOn)) return NextResponse.json({ error: "Bad start date" }, { status: 400 });

    // The client and the person must be in this account.
    const { data: contact } = await ctx.supabase.from("contacts").select("id").eq("id", contactId).eq("account_id", ctx.accountId).maybeSingle();
    if (!contact) return NextResponse.json({ error: "Client not found" }, { status: 404 });
    if (assignee) {
      const { data: member } = await ctx.supabase.from("profiles").select("user_id").eq("user_id", assignee).eq("account_id", ctx.accountId).maybeSingle();
      if (!member) return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
    }

    const rows = typeIds.map((t) => ({
      account_id: ctx.accountId,
      contact_id: contactId,
      compliance_type_id: t,
      assignee_id: (assignee as string | null | undefined) ?? null,
      starts_on: startsOn,
      created_by: ctx.userId,
    }));
    const { data, error } = await ctx.supabase.from("client_compliances").upsert(rows, { onConflict: "contact_id,compliance_type_id", ignoreDuplicates: true }).select("id");
    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
      if (error.code === "23503") return NextResponse.json({ error: "Unknown filing" }, { status: 400 });
      throw error;
    }

    const run = await runComplianceTasks(supabaseAdmin(), { today: todayIST(), accountId: ctx.accountId, contactId });
    return NextResponse.json({ added: data?.length ?? 0, tasks_created: run.created, unassigned: run.unassigned.length }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
