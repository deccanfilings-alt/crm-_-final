// GET /api/google/connect  -> Google's consent screen (optional Drive / Sheets, docs/google.md)
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { authUrl, STATE_COOKIE } from "@/lib/google/oauth";
import { configFor, newState, settingsRedirect } from "@/lib/google/server";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const cfg = await configFor(ctx.accountId);
    if (!cfg.configured) return settingsRedirect("not-configured");
    const state = newState();
    const res = NextResponse.redirect(authUrl(cfg, state), 302);
    res.cookies.set(STATE_COOKIE, `${state}.${ctx.userId}`, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/api/google",
      maxAge: 600,
    });
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
