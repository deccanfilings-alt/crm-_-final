import { NextResponse } from "next/server";

import { isWorkspaceSchemaMissing } from "./tokens";

/** Best-effort client IP (first x-forwarded-for hop), for rate limits only. */
export function clientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return request.headers.get("x-real-ip") ?? "unknown";
}

export function workspaceDbError(err: { code?: string; message?: string } | null | undefined, label: string) {
  if (isWorkspaceSchemaMissing(err)) {
    return NextResponse.json(
      { error: "Workspace isn't set up yet. Run migration 087_workspace_activity.sql in Supabase." },
      { status: 503 },
    );
  }
  console.error(`[workspace] ${label}:`, err?.message ?? err);
  return NextResponse.json({ error: `Could not ${label}` }, { status: 500 });
}

export const unauthorizedDevice = () =>
  NextResponse.json({ error: "Device not paired or revoked. Pair the app again." }, { status: 401 });
