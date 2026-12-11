// GET /api/workspace/work  (Workspace app 0.1.11+, Bearer device token)
//     What the app's picker can be "working on": a job, a task or a client
//     (docs/workspace.md, "Picker: jobs, tasks, clients").
//     ?kind=job|task|client   (default job)
//     ?scope=mine (default)   jobs / tasks assigned to me, clients I handle
//     ?scope=all              every open job / open task / client in the account
//     ?q=<text>               search (service / order, task title, client name / company / phone)
//     ?id=<uuid>              one item of that kind (restoring the last session), open or not
// -> { user: { id, name }, items: WorkItem[] }
//   WorkItem = { kind, id, title, detail, client_name, contact_id, job_id, due_date, mine }
//   The app sends job_id / action_item_id / contact_id with its activity;
//   /api/workspace/activity checks them and fills the client in.
// Older apps use /api/workspace/jobs (unchanged).
import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE, escapeLike } from "@/lib/jobs/api";
import { FINISHED_STAGES } from "@/lib/jobs/stages";
import { unauthorizedDevice, workspaceDbError } from "@/lib/workspace/http";
import { deviceFromRequest } from "@/lib/workspace/tokens";
import { toWorkItems, type WorkKind } from "@/lib/workspace/work-items";

const LIMIT = 300;
const CLIENT_LIMIT = 100;
const OPEN_TASK = ["todo", "in_progress", "review"];

export async function GET(request: Request) {
  const admin = supabaseAdmin();
  let device;
  try {
    device = await deviceFromRequest(admin, request);
  } catch (e) {
    return workspaceDbError({ message: e instanceof Error ? e.message : String(e) }, "check the device");
  }
  if (!device) return unauthorizedDevice();

  const url = new URL(request.url);
  const rawKind = url.searchParams.get("kind") ?? "job";
  if (!["job", "task", "client"].includes(rawKind)) return NextResponse.json({ error: "kind must be job, task or client" }, { status: 400 });
  const kind = rawKind as WorkKind;
  const id = url.searchParams.get("id");
  if (id && !UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const mine = url.searchParams.get("scope") !== "all";
  const q = url.searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const like = q ? `%${escapeLike(q).replace(/[,()]/g, " ")}%` : "";
  const acc = device.account_id;
  const me = device.user_id;

  let data: unknown[] | null = null;
  let error: { code?: string; message: string } | null = null;

  if (kind === "job") {
    let query = admin
      .from("jobs")
      .select("id, service_name, website_order_id, stage, due_date, assignee_id, contact_id, contact:contacts(name, company)")
      .eq("account_id", acc)
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(LIMIT);
    if (id) query = query.eq("id", id);
    else {
      query = query.not("stage", "in", `(${FINISHED_STAGES.join(",")})`);
      if (mine) query = query.eq("assignee_id", me);
      if (like) query = query.or(`service_name.ilike.${like},website_order_id.ilike.${like}`);
    }
    ({ data, error } = await query);
  } else if (kind === "task") {
    let query = admin
      .from("action_items")
      .select("id, title, status, priority, target_date, assignee_id, job_id, contact_id, contact:contacts(name, company), job:jobs(service_name)")
      .eq("account_id", acc)
      .order("target_date", { ascending: true, nullsFirst: false })
      .limit(LIMIT);
    if (id) query = query.eq("id", id);
    else {
      query = query.in("status", OPEN_TASK);
      if (mine) query = query.eq("assignee_id", me);
      if (like) query = query.ilike("title", like);
    }
    ({ data, error } = await query);
  } else {
    const run = (withHandler: boolean) => {
      let query = admin
        .from("contacts")
        .select(withHandler ? "id, name, company, phone, handled_by" : "id, name, company, phone")
        .eq("account_id", acc)
        .order("name", { ascending: true, nullsFirst: false })
        .limit(CLIENT_LIMIT);
      if (id) return query.eq("id", id);
      if (mine && withHandler) query = query.eq("handled_by", me);
      if (like) query = query.or(`name.ilike.${like},company.ilike.${like},phone.ilike.${like}`);
      return query;
    };
    ({ data, error } = await run(true));
    // Before migration 092 there is no "Handled by": "mine" can only search.
    if (error && ["42703", "PGRST204"].includes(error.code ?? "")) {
      if (mine && !like && !id) {
        data = [];
        error = null;
      } else ({ data, error } = await run(false));
    }
  }
  if (error) return workspaceDbError(error, `load ${kind}s`);

  const { data: profile } = await admin.from("profiles").select("full_name").eq("user_id", me).maybeSingle();
  return NextResponse.json({
    user: { id: me, name: profile?.full_name ?? null },
    items: toWorkItems(kind, (data ?? []) as Array<Record<string, unknown>>, me),
  });
}
