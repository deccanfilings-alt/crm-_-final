// GET /api/workspace/app-update   (the Workspace app, Bearer device token)
// The newest signed installer, for the app's own updater:
// -> { version, name, size, sha256, signature, parts: [{ url, size }] }
//    parts are short-lived signed links to the private bucket, in order.
// 404 when nothing signed has been uploaded. The app checks the Ed25519
// signature (key built into the app) and the sha256 before installing, so
// this route can't make a PC install anything the signing key didn't sign.
import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { unauthorizedDevice, workspaceDbError } from "@/lib/workspace/http";
import { INSTALLER_BUCKET, INSTALLER_META, parseInstallerMeta } from "@/lib/workspace/installer";
import { deviceFromRequest } from "@/lib/workspace/tokens";

const LINK_TTL_SECONDS = 30 * 60;

export async function GET(request: Request) {
  const admin = supabaseAdmin();
  let device;
  try {
    device = await deviceFromRequest(admin, request);
  } catch (e) {
    return workspaceDbError({ message: e instanceof Error ? e.message : String(e) }, "check the device");
  }
  if (!device) return unauthorizedDevice();

  const bucket = admin.storage.from(INSTALLER_BUCKET);
  const { data, error } = await bucket.download(INSTALLER_META);
  const info = !error && data ? parseInstallerMeta(await data.text()) : null;
  if (!info || !info.signature) {
    return NextResponse.json({ error: "No signed update has been published." }, { status: 404 });
  }

  const parts: Array<{ url: string; size: number }> = [];
  for (const p of info.parts) {
    const { data: s, error: e } = await bucket.createSignedUrl(p.path, LINK_TTL_SECONDS);
    if (e || !s?.signedUrl) {
      console.error("[workspace/app-update] signed link failed:", e?.message);
      return NextResponse.json({ error: "The update isn't available right now." }, { status: 503 });
    }
    parts.push({ url: s.signedUrl, size: p.size });
  }

  return NextResponse.json(
    { version: info.version, name: info.name, size: info.size, sha256: info.sha256, signature: info.signature, parts },
    { headers: { "Cache-Control": "no-store" } },
  );
}
