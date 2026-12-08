// POST /api/workspace/activity  (Workspace app, Bearer device token)
//      { segments: [...] }  up to 500 per call
//      -> { accepted: [ids], rejected: [{ id, error }] }
//
// Idempotent on segment id: a batch sent twice stores each row once, and
// ids already stored count as accepted so the app can delete them
// locally. The privacy rules are re-applied here (lib/workspace/segments).
// A job id that isn't in the device's account is dropped (row kept, no job).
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

  // Jobs must belong to the device's account.
  const jobIds = [...new Set(rows.map((r) => r.job_id).filter((j): j is string => !!j))];
  if (jobIds.length > 0) {
    const { data: jobs, error } = await admin.from("jobs").select("id").eq("account_id", device.account_id).in("id", jobIds);
    if (error) return workspaceDbError(error, "check jobs");
    const ok = new Set((jobs ?? []).map((j: { id: string }) => j.id));
    for (const r of rows) if (r.job_id && !ok.has(r.job_id)) r.job_id = null;
  }

  if (rows.length > 0) {
    const full = rows.map((r) => ({ ...r, account_id: device.account_id, user_id: device.user_id, device_id: device.id }));
    let { error } = await admin.from("workspace_activity").upsert(full, { onConflict: "id", ignoreDuplicates: true });
    if (error && (error.code === "PGRST204" || error.code === "42703")) {
      // No clicks column yet (090 not applied).
      ({ error } = await admin.from("workspace_activity").upsert(
        full.map(({ clicks: _clicks, ...rest }) => rest),
        { onConflict: "id", ignoreDuplicates: true },
      ));
    }
    if (error) return workspaceDbError(error, "save activity");
  }

  return NextResponse.json({ accepted: rows.map((r) => r.id), rejected });
}
