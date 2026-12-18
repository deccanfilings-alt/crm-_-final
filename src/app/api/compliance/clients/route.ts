// Which filings each client has (docs/work-assignment.md, "Compliance calendar").
//   GET   everyone: ?contact_id=  one client's filings; ?type_id= one filing's clients;
//         neither: all (up to 5000). -> { ready, rows: [...] }
//   POST  Team Leaders and owners: { contact_id | contact_ids: [...], type_ids: [...],
//         assignee_id?, starts_on? } adds the filings to one client or many
//         (ones a client already has are left as they are), then makes the
//         due tasks straight away.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingSchema, runComplianceTasks } from "@/lib/compliance/generate";
import { findClientConflicts, type TypeCode } from "@/lib/compliance/conflict-check";
import { earliestStart } from "@/lib/compliance/conflicts";
import { isDate } from "@/lib/compliance/input";

const UUID = /^[0-9a-f-]{36}$/i;
const FIELDS =
  "id, contact_id, compliance_type_id, assignee_id, starts_on, active, notes, created_at, contact:contacts(id, name, phone, handled_by), type:compliance_types(id, name, team), assignee:profiles!client_compliances_assignee_id_fkey(full_name)";

export async function GET(req: Request) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const sp = new URL(req.url).searchParams;
    const contactId = sp.get("contact_id");
    const typeId = sp.get("type_id");
    let q = db.from("client_compliances").select(FIELDS).eq("account_id", ctx.accountId);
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
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("agent");
    const db = supabaseAdmin();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const contactIds = [
      ...new Set(
        Array.isArray(body?.contact_ids)
          ? body.contact_ids.filter((x): x is string => typeof x === "string")
          : typeof body?.contact_id === "string"
            ? [body.contact_id]
            : [],
      ),
    ];
    const typeIds = Array.isArray(body?.type_ids) ? body.type_ids.filter((x): x is string => typeof x === "string" && UUID.test(x)) : [];
    const assignee = body?.assignee_id;
    const startsOn = body?.starts_on ?? todayIST();
    if (!contactIds.length || !contactIds.every((c) => UUID.test(c))) return NextResponse.json({ error: "Pick a client" }, { status: 400 });
    if (contactIds.length > 500) return NextResponse.json({ error: "Up to 500 clients at a time" }, { status: 400 });
    if (!typeIds.length || typeIds.length > 50) return NextResponse.json({ error: "Pick at least one filing" }, { status: 400 });
    if (assignee !== undefined && assignee !== null && (typeof assignee !== "string" || !UUID.test(assignee))) {
      return NextResponse.json({ error: "Bad person" }, { status: 400 });
    }
    if (!isDate(startsOn)) return NextResponse.json({ error: "Bad start date" }, { status: 400 });
    if (startsOn < earliestStart(todayIST())) return NextResponse.json({ error: "The start date can be at most a year back" }, { status: 400 });

    // The clients, filings and the person must be in this account.
    const found = new Set<string>();
    for (let i = 0; i < contactIds.length; i += 200) {
      const { data } = await db.from("contacts").select("id").eq("account_id", ctx.accountId).in("id", contactIds.slice(i, i + 200));
      for (const c of data ?? []) found.add(c.id as string);
    }
    if (found.size !== contactIds.length) return NextResponse.json({ error: contactIds.length === 1 ? "Client not found" : "Some clients weren't found" }, { status: 404 });
    const { data: ownTypes, error: typeErr } = await db.from("compliance_types").select("id, code, name").eq("account_id", ctx.accountId).in("id", typeIds);
    if (typeErr) {
      if (isMissingSchema(typeErr)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
      throw typeErr;
    }
    if ((ownTypes ?? []).length !== typeIds.length) return NextResponse.json({ error: "Unknown filing" }, { status: 400 });

    // Monthly and quarterly (QRMP) versions of the same return can't both be on.
    const clash = await findClientConflicts(db, ctx.accountId, contactIds, (ownTypes ?? []) as TypeCode[]);
    if (clash) return NextResponse.json({ error: clash }, { status: 409 });
    if (assignee) {
      const { data: member } = await db.from("profiles").select("user_id").eq("user_id", assignee).eq("account_id", ctx.accountId).maybeSingle();
      if (!member) return NextResponse.json({ error: "That person isn't in your team" }, { status: 400 });
    }

    const rows = contactIds.flatMap((contactId) =>
      typeIds.map((t) => ({
        account_id: ctx.accountId,
        contact_id: contactId,
        compliance_type_id: t,
        assignee_id: (assignee as string | null | undefined) ?? null,
        starts_on: startsOn,
        created_by: ctx.userId,
      })),
    );
    if (rows.length > 5000) return NextResponse.json({ error: "Too many at once: add fewer clients or filings" }, { status: 400 });
    let added = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error } = await db
        .from("client_compliances")
        .upsert(rows.slice(i, i + 500), { onConflict: "contact_id,compliance_type_id", ignoreDuplicates: true })
        .select("id");
      if (error) {
        if (isMissingSchema(error)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
        if (error.code === "23503") return NextResponse.json({ error: "Unknown filing" }, { status: 400 });
        throw error;
      }
      added += data?.length ?? 0;
    }

    const run = await runComplianceTasks(supabaseAdmin(), {
      today: todayIST(),
      accountId: ctx.accountId,
      ...(contactIds.length === 1 ? { contactId: contactIds[0] } : {}),
    });
    return NextResponse.json({ added, tasks_created: run.created, unassigned: run.unassigned.length }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
