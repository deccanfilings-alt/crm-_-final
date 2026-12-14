// POST /api/compliance/generate   (Team Leaders and owners)
// "Make upcoming tasks now": the same as the daily job, for this account only.
// -> { ready, created, already, unassigned: [{ client, filing, period }] }
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { runComplianceTasks } from "@/lib/compliance/generate";

export async function POST() {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("agent");
    const admin = supabaseAdmin();
    const run = await runComplianceTasks(admin, { today: todayIST(), accountId: ctx.accountId });
    if (!run.ready) return NextResponse.json({ ready: false, created: 0, already: 0, unassigned: [] });

    // Names for the "nobody to give it to" list.
    const contactIds = [...new Set(run.unassigned.map((u) => u.contact_id))].slice(0, 200);
    const typeIds = [...new Set(run.unassigned.map((u) => u.compliance_type_id))];
    const [contacts, types] = await Promise.all([
      contactIds.length ? admin.from("contacts").select("id, name").in("id", contactIds) : { data: [] },
      typeIds.length ? admin.from("compliance_types").select("id, name").in("id", typeIds) : { data: [] },
    ]);
    const cName = new Map((contacts.data ?? []).map((c: { id: string; name: string | null }) => [c.id, c.name ?? "Client"]));
    const tName = new Map((types.data ?? []).map((t: { id: string; name: string }) => [t.id, t.name]));
    return NextResponse.json({
      ready: true,
      created: run.created,
      already: run.already,
      unassigned: run.unassigned.slice(0, 200).map((u) => ({ client: cName.get(u.contact_id) ?? "Client", filing: tName.get(u.compliance_type_id) ?? "Filing", period: u.period })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
