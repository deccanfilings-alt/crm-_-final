// GET /api/workspace/jobs  (Workspace app, Bearer device token)
//     Open jobs for the app's job picker.
//     ?scope=mine (default)  jobs assigned to the device's user
//     ?scope=all             every open job in the account
//     ?id=<job uuid>         one job (deep link "Open in Workspace"), open or not
//     ?q=<text>              filter by service or order id (the app also filters by client)
// -> { user: { id, name }, jobs: [{ id, service_name, website_order_id, stage, due_date, client_name }] }
import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { UUID_RE, escapeLike } from "@/lib/jobs/api";
import { FINISHED_STAGES } from "@/lib/jobs/stages";
import { unauthorizedDevice, workspaceDbError } from "@/lib/workspace/http";
import { deviceFromRequest } from "@/lib/workspace/tokens";

const LIMIT = 300;

type JobRow = {
  id: string;
  service_name: string;
  website_order_id: string;
  stage: string;
  due_date: string | null;
  assignee_id: string | null;
  contact: { name: string | null; company: string | null } | Array<{ name: string | null; company: string | null }> | null;
};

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
  const id = url.searchParams.get("id");
  const scope = url.searchParams.get("scope") === "all" ? "all" : "mine";
  const q = url.searchParams.get("q")?.trim().slice(0, 100) ?? "";

  let query = admin
    .from("jobs")
    .select("id, service_name, website_order_id, stage, due_date, assignee_id, contact:contacts(name, company)")
    .eq("account_id", device.account_id)
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(LIMIT);

  if (id) {
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
    query = query.eq("id", id);
  } else {
    query = query.not("stage", "in", `(${FINISHED_STAGES.join(",")})`);
    if (scope === "mine") query = query.eq("assignee_id", device.user_id);
    if (q) {
      const like = `%${escapeLike(q).replace(/[,()]/g, " ")}%`;
      query = query.or(`service_name.ilike.${like},website_order_id.ilike.${like}`);
    }
  }

  const { data, error } = await query;
  if (error) return workspaceDbError(error, "load jobs");

  const { data: profile } = await admin.from("profiles").select("full_name").eq("user_id", device.user_id).maybeSingle();

  const jobs = ((data ?? []) as JobRow[]).map((j) => {
    const c = Array.isArray(j.contact) ? j.contact[0] : j.contact;
    return {
      id: j.id,
      service_name: j.service_name,
      website_order_id: j.website_order_id,
      stage: j.stage,
      due_date: j.due_date,
      mine: j.assignee_id === device.user_id,
      client_name: c?.company || c?.name || null,
    };
  });
  return NextResponse.json({ user: { id: device.user_id, name: profile?.full_name ?? null }, jobs });
}
