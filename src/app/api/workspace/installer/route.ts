// GET /api/workspace/installer   (any signed-in member)
//   -> { version, name, size, sha256, download_url } or 404 when none is uploaded.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { INSTALLER_BUCKET, INSTALLER_META, parseInstallerMeta } from "@/lib/workspace/installer";

export async function GET() {
  try {
    await requireRole("viewer");
    const { data, error } = await supabaseAdmin().storage.from(INSTALLER_BUCKET).download(INSTALLER_META);
    const info = !error && data ? parseInstallerMeta(await data.text()) : null;
    if (!info) return NextResponse.json({ error: "The installer hasn't been uploaded yet." }, { status: 404 });
    return NextResponse.json(
      { version: info.version, name: info.name, size: info.size, sha256: info.sha256, download_url: "/api/workspace/installer/download" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
