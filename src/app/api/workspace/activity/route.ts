// POST /api/workspace/activity  (Workspace app, Bearer device token)
//      { segments: [...] }  up to 500 per call
//      -> { accepted: [ids], rejected: [{ id, error }] }
//
// Idempotent on segment id: a batch sent twice stores each row once, and
// ids already stored count as accepted so the app can delete them
// locally. The privacy rules are re-applied here (lib/workspace/segments).
// A job, task or client id that isn't in the device's account is dropped
// (row kept). The client is filled in from the task or job when the app
// didn't pick one, and a task's job too, so time adds up per client even
// from older apps (migration 102; before it these two fields are left out).
// Chrome extension devices (lib/workspace/tokens isChromeDevice) are cut
// down to work sites only: other sites are stored as "other", no clicks.
// Click counts are saved once migration 090 is in; before that they're
// left out so the time is still stored.
import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { unauthorizedDevice, workspaceDbError } from "@/lib/workspace/http";
import { MAX_BATCH, checkSegment, type ActivityRow } from "@/lib/workspace/segments";
import { deviceFromRequest, isChromeDevice } from "@/lib/workspace/tokens";

export async function POST(request: Request) {
  const admin = supabaseAdmin();
  let device;
  try {
    device = await deviceFromRequest(admin, request);
  } catch (e) {
    return workspaceDbError({ message: e instanceof Error ? e.message : String(e) }, "check the device");
  }
  if (!device) return unauthorizedDevice();

  const rl = checkRateLimit(`workspace-activity:${device.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.success) return rateLimitResponse(rl);

  const body = (await request.json().catch(() => null)) as { segments?: unknown } | null;
  if (!body || !Array.isArray(body.segments)) {
    return NextResponse.json({ error: "Send { segments: [...] }" }, { status: 400 });
  }
  if (body.segments.length > MAX_BATCH) {
    return NextResponse.json({ error: `At most ${MAX_BATCH} segments per call` }, { status: 413 });
  }

  const now = Date.now();
  // The Chrome extension: only work sites by name, everything else "other".
  const workOnly = isChromeDevice(device.device_name);
  const rows: ActivityRow[] = [];
  const rejected: Array<{ id: string | null; error: string }> = [];
  const seen = new Set<string>();
  for (const raw of body.segments) {
    const c = checkSegment(raw, now, undefined, { workOnly });
    if (!c.ok) rejected.push({ id: c.id, error: c.error });
    else if (!seen.has(c.row.id)) {
      seen.add(c.row.id);
      rows.push(c.row);
    }
  }

  // Tasks, jobs and clients must belong to the device's account.
  const ids = (k: "job_id" | "action_item_id" | "contact_id") => [...new Set(rows.map((r) => r[k]).filter((v): v is string => !!v))];
  const acc = device.account_id;
  const taskIds = ids("action_item_id");
  const tasks = new Map<string, { job_id: string | null; contact_id: string | null }>();
  if (taskIds.length > 0) {
    const { data, error } = await admin.from("action_items").select("id, job_id, contact_id").eq("account_id", acc).in("id", taskIds);
    if (error) return workspaceDbError(error, "check tasks");
    for (const t of (data ?? []) as Array<{ id: string; job_id: string | null; contact_id: string | null }>) tasks.set(t.id, t);
  }
  for (const r of rows) {
    if (!r.action_item_id) continue;
    const t = tasks.get(r.action_item_id);
    if (!t) r.action_item_id = null;
    else {
      r.job_id ??= t.job_id;
      r.contact_id ??= t.contact_id;
    }
  }

  const jobIds = ids("job_id");
  if (jobIds.length > 0) {
    const { data: jobs, error } = await admin.from("jobs").select("id, contact_id").eq("account_id", acc).in("id", jobIds);
    if (error) return workspaceDbError(error, "check jobs");
    const ok = new Map((jobs ?? []).map((j: { id: string; contact_id: string | null }) => [j.id, j.contact_id]));
    for (const r of rows) {
      if (!r.job_id) continue;
      if (!ok.has(r.job_id)) r.job_id = null;
      else r.contact_id ??= ok.get(r.job_id) ?? null;
    }
  }

  const contactIds = ids("contact_id");
  if (contactIds.length > 0) {
    const { data, error } = await admin.from("contacts").select("id").eq("account_id", acc).in("id", contactIds);
    if (error) return workspaceDbError(error, "check clients");
    const ok = new Set((data ?? []).map((c: { id: string }) => c.id));
    for (const r of rows) if (r.contact_id && !ok.has(r.contact_id)) r.contact_id = null;
  }

  if (rows.length > 0) {
    const full = rows.map((r) => ({ ...r, account_id: acc, user_id: device.user_id, device_id: device.id }));
    const missing = (e: { code?: string } | null) => !!e && (e.code === "PGRST204" || e.code === "42703");
    const save = (list: Array<Record<string, unknown>>) =>
      admin.from("workspace_activity").upsert(list, { onConflict: "id", ignoreDuplicates: true });
    let { error } = await save(full);
    if (missing(error)) {
      // No task / client columns yet (102 not applied).
      ({ error } = await save(full.map(({ action_item_id: _t, contact_id: _c, ...rest }) => rest)));
    }
    if (missing(error)) {
      // No clicks column either (090 not applied).
      ({ error } = await save(full.map(({ action_item_id: _t, contact_id: _c, clicks: _clicks, ...rest }) => rest)));
    }
    if (error) return workspaceDbError(error, "save activity");
  }

  return NextResponse.json({ accepted: rows.map((r) => r.id), rejected });
}
