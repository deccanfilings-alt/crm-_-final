// GET  /api/workspace/shift   (Workspace app, Bearer device token)
//      -> { status: "none" | "active" | "paused", clocked_out_today, break_started_at }
// POST /api/workspace/shift   { action: "start_break" | "resume" }
//      -> the same, after the change. 409 if not valid now (e.g. not clocked in).
//
// Linked break (docs/workspace.md): a break started or ended in the app is
// recorded on the person's CRM shift, and the app follows breaks and
// clock-outs made in the CRM. Clocking in and out stay in the CRM.
// POST needs migration 105 (wam_app_break); GET works without it.
import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { unauthorizedDevice, workspaceDbError } from "@/lib/workspace/http";
import { isBreakAction, loadClock } from "@/lib/workspace/shift";
import { deviceFromRequest } from "@/lib/workspace/tokens";

const missing = (code?: string) => ["42P01", "42883", "42704", "PGRST202", "PGRST205"].includes(code ?? "");

const notSetUp = (what: string) =>
  NextResponse.json({ error: `Time tracking isn't set up for the app yet (${what}).` }, { status: 503 });

async function device(request: Request) {
  const admin = supabaseAdmin();
  try {
    return { admin, device: await deviceFromRequest(admin, request) };
  } catch (e) {
    return { admin, failed: workspaceDbError({ message: e instanceof Error ? e.message : String(e) }, "check the device") };
  }
}

async function clockResponse(admin: ReturnType<typeof supabaseAdmin>, userId: string) {
  const res = await loadClock(admin, userId);
  if ("error" in res) {
    if (missing(res.error.code)) return notSetUp("migration 072");
    console.error("[workspace] clock not loaded:", res.error.message);
    return NextResponse.json({ error: "Could not load the clock" }, { status: 500 });
  }
  return NextResponse.json(res.state);
}

export async function GET(request: Request) {
  const d = await device(request);
  if (d.failed) return d.failed;
  if (!d.device) return unauthorizedDevice();
  return clockResponse(d.admin, d.device.user_id);
}

export async function POST(request: Request) {
  const d = await device(request);
  if (d.failed) return d.failed;
  if (!d.device) return unauthorizedDevice();

  const rl = checkRateLimit(`workspace-shift:${d.device.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.success) return rateLimitResponse(rl);

  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (!isBreakAction(body?.action)) {
    return NextResponse.json({ error: "action must be start_break or resume" }, { status: 400 });
  }

  const { error } = await d.admin.rpc("wam_app_break", { p_user: d.device.user_id, p_action: body.action });
  if (error) {
    if (missing(error.code)) return notSetUp("migration 105");
    if (error.code === "22023") {
      // Not valid now (not clocked in, already on a break...): say so, with the real state.
      const res = await loadClock(d.admin, d.device.user_id);
      return NextResponse.json({ error: error.message, ...("state" in res ? res.state : {}) }, { status: 409 });
    }
    if (error.code === "42501") return unauthorizedDevice();
    console.error("[workspace] break not changed:", error.message);
    return NextResponse.json({ error: "Could not change the break" }, { status: 500 });
  }
  return clockResponse(d.admin, d.device.user_id);
}
