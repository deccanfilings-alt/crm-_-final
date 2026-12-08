// POST /api/contacts/handler-import   (Team Leaders and owners)
// Fill Handled by from past records: a CSV saved from the old Excel, with a
// client column (phone, email or name) and a handled-by column (staff name
// or email). The browser reads the file and sends only those two columns.
//   { match_by: "phone"|"email"|"name", rows: [{ client, staff }],
//     staff_map?: { "<name in sheet>": "<user id>" | "skip" },
//     replace_existing?: boolean, file_name?: string,
//     apply?: boolean, expected?: n }
// Without apply: a preview. With apply: one batch (source "import"), logged
// and undoable from Recent bulk changes, like bulk Set Handled by (migration 093).
// Matching rules: src/lib/contacts/handler-import.ts.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { countByPerson } from "@/lib/contacts/bulk-handler";
import { MAX_IMPORT_ROWS, planImport, type ContactRow, type ImportRow, type MatchBy, type Member } from "@/lib/contacts/handler-import";

const PAGE = 1000;
const MAX_CELL = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PgErr = { code?: string; message?: string } | null;

async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PgErr }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message ?? "query failed"), { code: error.code });
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

function parseRows(raw: unknown): ImportRow[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_IMPORT_ROWS) return null;
  const rows: ImportRow[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const { client, staff } = r as Record<string, unknown>;
    if ((client != null && typeof client !== "string") || (staff != null && typeof staff !== "string")) return null;
    rows.push({ client: String(client ?? "").slice(0, MAX_CELL), staff: String(staff ?? "").slice(0, MAX_CELL) });
  }
  return rows;
}

function parseStaffMap(raw: unknown): Record<string, string> | null {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string" || (v !== "skip" && !UUID_RE.test(v))) return null;
    out[k.slice(0, MAX_CELL)] = v;
  }
  return out;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const rl = checkRateLimit(`handler-import:${ctx.userId}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!rl.success) return rateLimitResponse(rl);

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Send JSON" }, { status: 400 });
    const matchBy = (["phone", "email", "name"] as const).find((m) => m === body.match_by) as MatchBy | undefined;
    if (!matchBy) return NextResponse.json({ error: "Choose how to find clients: phone, email or name" }, { status: 400 });
    const rows = parseRows(body.rows);
    if (!rows) return NextResponse.json({ error: `Send up to ${MAX_IMPORT_ROWS} rows of { client, staff }` }, { status: 400 });
    const chosen = parseStaffMap(body.staff_map);
    if (!chosen) return NextResponse.json({ error: "Invalid staff choices" }, { status: 400 });
    const replaceExisting = body.replace_existing === true;
    const fileName = typeof body.file_name === "string" ? body.file_name.slice(0, 120) : "file";

    const db = supabaseAdmin();
    const { data: memberRows, error: mErr } = await db.from("profiles").select("user_id, full_name, email").eq("account_id", ctx.accountId);
    if (mErr) throw mErr;
    const members = (memberRows ?? []) as Member[];
    const names = new Map(members.map((m) => [m.user_id, m.full_name || m.email || "Unnamed"]));

    let contacts: ContactRow[];
    try {
      contacts = await all<ContactRow>((a, b) =>
        db.from("contacts").select("id, name, phone, email, handled_by").eq("account_id", ctx.accountId).order("id").range(a, b),
      );
    } catch (e) {
      if (["42703", "PGRST204"].includes((e as { code?: string }).code ?? "")) {
        return NextResponse.json({ error: "Handled by isn't set up yet (migration 092)." }, { status: 503 });
      }
      throw e;
    }

    const plan = planImport(rows, { matchBy, contacts, members, chosen, replaceExisting });
    const name = (id: string | null) => (id ? names.get(id) ?? "Someone who left" : null);
    const preview = {
      rows: plan.rows,
      will_change: plan.changes.length,
      skipped: plan.skipped,
      staff: plan.staff.map((s) => ({ ...s, name: name(s.user_id) })),
      by_person: countByPerson(plan.changes).map((p) => ({ ...p, name: name(p.user_id) })),
      sample: plan.changes.slice(0, 25).map((c) => ({ id: c.contact_id, name: c.name, from: name(c.from), to: name(c.to) })),
      not_found_sample: plan.not_found_sample,
      conflict_sample: plan.conflict_sample,
    };

    if (body.apply !== true) return NextResponse.json(preview);

    if (body.expected !== plan.changes.length) {
      return NextResponse.json({ error: "The numbers changed since the preview. Check them and confirm again.", preview }, { status: 409 });
    }
    if (plan.changes.length === 0) return NextResponse.json({ batch_id: null, changed: 0 });

    const { data, error } = await db.rpc("apply_contact_handler_batch", {
      p_account: ctx.accountId,
      p_actor: ctx.userId,
      p_source: "import",
      p_label: `Import from ${fileName}: ${plan.changes.length} clients`,
      p_filters: {
        file_name: fileName,
        match_by: matchBy,
        rows: plan.rows,
        replace_existing: replaceExisting,
        staff_map: Object.keys(chosen).length,
      },
      p_changes: plan.changes.map((c) => ({ contact_id: c.contact_id, from: c.from, to: c.to })),
    });
    if (error) {
      if (["PGRST202", "42883", "42P01", "PGRST205"].includes(error.code ?? "")) {
        return NextResponse.json({ error: "Bulk changes aren't set up yet (migration 093)." }, { status: 503 });
      }
      throw error;
    }
    return NextResponse.json(data as { batch_id: string; changed: number });
  } catch (err) {
    return toErrorResponse(err);
  }
}
