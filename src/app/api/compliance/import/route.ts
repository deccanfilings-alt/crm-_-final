// Compliance import from a sheet (docs/work-assignment.md, "Compliance calendar").
//   POST  Team Leaders and owners:
//         { rows: [{ line, client, phone, filings, person, starts_on, gstin?, business? }], apply?: boolean }
//         gstin / business need migration 109 (one client, several GSTINs).
//         Without apply: a preview (each row's client, filings, person, or the problem).
//         With apply: adds the good rows' filings (ones a client already has are left
//         as they are), then makes the due tasks once for the whole account.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingSchema, runComplianceTasks } from "@/lib/compliance/generate";
import { NEEDS_109, gstinReady, linkKey } from "@/lib/compliance/gstin";
import { MAX_COMPLIANCE_IMPORT_ROWS, planComplianceImport, type ImportContact, type ImportInput, type ImportType } from "@/lib/compliance/import";
import type { Member } from "@/lib/contacts/handler-import";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const PAGE = 1000;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

function parseRows(raw: unknown): ImportInput[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_COMPLIANCE_IMPORT_ROWS) return null;
  const out: ImportInput[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    out.push({
      line: typeof o.line === "number" ? o.line : out.length + 2,
      client: str(o.client, 200),
      phone: str(o.phone, 40),
      filings: str(o.filings, 1000),
      person: str(o.person, 120),
      starts_on: str(o.starts_on, 20),
      gstin: str(o.gstin, 40),
      business: str(o.business, 300),
    });
  }
  return out;
}

export async function POST(req: Request) {
  try {
    // Compliance is open to everyone (14 Dec 2026). Its tables only let
    // admins write (and staff only see their own tasks), so use the service
    // client; every query here is limited to ctx.accountId.
    const ctx = await requireRole("agent");
    const db = supabaseAdmin();
    const rl = checkRateLimit(`compliance-import:${ctx.userId}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!rl.success) return rateLimitResponse(rl);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const rows = parseRows(body?.rows);
    if (!rows) return NextResponse.json({ error: `Send 1 to ${MAX_COMPLIANCE_IMPORT_ROWS} rows` }, { status: 400 });
    const apply = body?.apply === true;
    const today = todayIST();
    const ready109 = await gstinReady(db);
    if (!ready109 && rows.some((r) => r.gstin?.trim())) {
      return NextResponse.json({ error: `${NEEDS_109} Until then, set the GSTIN column to (none).` }, { status: 409 });
    }

    const { data: typeRows, error: tErr } = await db.from("compliance_types").select("id, code, name, active, rule").eq("account_id", ctx.accountId);
    if (tErr) {
      if (isMissingSchema(tErr)) return NextResponse.json({ error: "Run migration 106 first" }, { status: 409 });
      throw tErr;
    }
    const { data: memberRows, error: mErr } = await db.from("profiles").select("user_id, full_name, email, account_role").eq("account_id", ctx.accountId);
    if (mErr) throw mErr;
    const members = ((memberRows ?? []) as (Member & { account_role?: string })[]).filter((m) => m.account_role !== "viewer");

    const contacts: ImportContact[] = [];
    for (let from = 0; from < 200_000; from += PAGE) {
      const { data, error } = await db.from("contacts").select("id, name, phone, gstin, company").eq("account_id", ctx.accountId).order("id").range(from, from + PAGE - 1);
      if (error) throw error;
      contacts.push(...((data ?? []) as ImportContact[]));
      if ((data ?? []).length < PAGE) break;
    }

    // Filings clients already have on, for the monthly / QRMP check.
    const codeById = new Map(((typeRows ?? []) as ImportType[]).map((t) => [t.id, t.code]));
    // Keyed by client and GSTIN ('' = the main one).
    const existing = new Map<string, string[]>();
    const existingLinks = new Set<string>();
    for (let from = 0; from < 200_000; from += PAGE) {
      const { data, error } = await db
        .from("client_compliances")
        .select(`contact_id, compliance_type_id, active${ready109 ? ", gstin" : ""}`)
        .eq("account_id", ctx.accountId)
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      for (const l of (data ?? []) as unknown as { contact_id: string; compliance_type_id: string; active: boolean; gstin?: string | null }[]) {
        existingLinks.add(linkKey(l.contact_id, l.compliance_type_id, l.gstin));
        if (!l.active) continue;
        const reg = `${l.contact_id}|${l.gstin ?? ""}`;
        existing.set(reg, [...(existing.get(reg) ?? []), codeById.get(l.compliance_type_id) ?? ""]);
      }
      if ((data ?? []).length < PAGE) break;
    }

    const plan = planComplianceImport(rows, { types: (typeRows ?? []) as ImportType[], contacts, members, today, existing, existingLinks });
    const names = new Map(members.map((m) => [m.user_id, m.full_name || m.email || "Unnamed"]));
    const preview = plan.rows.map((r) => ({ ...r, person_name: r.person_id ? names.get(r.person_id) ?? null : null }));

    if (!apply) return NextResponse.json({ rows: preview, links: plan.links.length });

    let added = 0;
    for (let i = 0; i < plan.links.length; i += 500) {
      const chunk = plan.links.slice(i, i + 500).map((l) => ({
        account_id: ctx.accountId,
        contact_id: l.contact_id,
        compliance_type_id: l.type_id,
        assignee_id: l.assignee_id,
        starts_on: l.starts_on,
        created_by: ctx.userId,
        ...(ready109 ? { gstin: l.gstin ?? "", business_name: l.business_name ?? null } : {}),
      }));
      const { data, error } = await db
        .from("client_compliances")
        .upsert(chunk, { onConflict: ready109 ? "contact_id,compliance_type_id,gstin" : "contact_id,compliance_type_id", ignoreDuplicates: true })
        .select("id");
      if (error) throw error;
      added += data?.length ?? 0;
    }
    const run = await runComplianceTasks(supabaseAdmin(), { today, accountId: ctx.accountId });
    return NextResponse.json({ added, already: plan.links.length - added, tasks_created: run.created, unassigned: run.unassigned.length });
  } catch (err) {
    return toErrorResponse(err);
  }
}
