// POST /api/workspace/devices  (the Workspace app, no session)
//      { code: "ABCD-EFGH", device_name, kind?: "chrome" } -> { token, device_id, user: { name } }
//      kind "chrome" = the Chrome extension: named "Chrome · <name>", work sites only.
//      Uses up the pairing code; the token is returned once, only its hash is kept.
// GET  /api/workspace/devices  (signed-in user)
//      Your own devices; the owner sees every device in the account.
//      -> { devices: [..., app_version], latest_version } (app_version from migration 096)
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { canSeeWorkspaceTime } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { clientIp, workspaceDbError } from "@/lib/workspace/http";
import { CHROME_DEVICE_PREFIX, isWorkspaceSchemaMissing, newDeviceToken, normalizePairingCode, sha256 } from "@/lib/workspace/tokens";
import { INSTALLER_BUCKET, INSTALLER_META, parseInstallerMeta } from "@/lib/workspace/installer";

export async function POST(request: Request) {
  const rl = checkRateLimit(`workspace-devices:${clientIp(request)}`, { limit: 10, windowMs: 10 * 60_000 });
  if (!rl.success) return rateLimitResponse(rl);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const code = normalizePairingCode(body?.code);
  if (!code) return NextResponse.json({ error: "Enter the 8-character code shown in the CRM" }, { status: 400 });
  const rawName = typeof body?.device_name === "string" ? body.device_name.replace(/[\u0000-\u001f]/g, "").trim() : "";
  const deviceName =
    body?.kind === "chrome"
      ? (CHROME_DEVICE_PREFIX + (rawName || "browser")).slice(0, 100)
      : (rawName || "Workspace PC").slice(0, 100);

  const admin = supabaseAdmin();
  // Single use: only one request can flip used_at from NULL.
  const { data: used, error } = await admin
    .from("workspace_pairing_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", sha256(code))
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("account_id, user_id")
    .maybeSingle();
  if (error) return workspaceDbError(error, "check the code");
  if (!used) return NextResponse.json({ error: "That code is wrong, used or expired. Make a new one in the CRM." }, { status: 400 });

  const { data: profile } = await admin
    .from("profiles")
    .select("account_id, full_name")
    .eq("user_id", used.user_id)
    .maybeSingle();
  if (!profile || profile.account_id !== used.account_id) {
    return NextResponse.json({ error: "This user is no longer in the account" }, { status: 403 });
  }

  const token = newDeviceToken();
  const { data: device, error: insErr } = await admin
    .from("workspace_devices")
    .insert({ account_id: used.account_id, user_id: used.user_id, device_name: deviceName, token_hash: sha256(token), last_seen_at: new Date().toISOString() })
    .select("id")
    .single();
  if (insErr) return workspaceDbError(insErr, "register the device");

  return NextResponse.json(
    { token, device_id: device.id, user: { id: used.user_id, name: profile.full_name ?? null } },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    // Own devices only; owners see everyone's (last seen is tracking data).
    // RLS says the same from migration 091. token_hash isn't readable.
    const load = (cols: string) => {
      let q = ctx.supabase
        .from("workspace_devices")
        .select(cols)
        .eq("account_id", ctx.accountId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (!canSeeWorkspaceTime(ctx.role)) q = q.eq("user_id", ctx.userId);
      return q;
    };
    const COLS = "id, user_id, device_name, created_at, last_seen_at, revoked_at";
    let { data, error } = await load(`${COLS}, app_version`);
    if (error && isWorkspaceSchemaMissing(error)) ({ data, error } = await load(COLS)); // before migration 096
    if (error) return workspaceDbError(error, "load devices");
    return NextResponse.json({ devices: data ?? [], latest_version: await latestVersion() });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/** The version staff are being offered (the newest uploaded installer), or null. */
async function latestVersion(): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin().storage.from(INSTALLER_BUCKET).download(INSTALLER_META);
    if (error || !data) return null;
    return parseInstallerMeta(await data.text())?.version ?? null;
  } catch {
    return null;
  }
}
