// GET /api/google/callback  Google sends people back here after the consent screen.
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/account";
import { isGoogleSchemaMissing } from "@/lib/google/connection";
import { exchangeCode, googleEmail, hasDriveScope, revokeToken, STATE_COOKIE } from "@/lib/google/oauth";
import { configFor, googleCrypto, settingsRedirect } from "@/lib/google/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";

function done(result: string): NextResponse {
  const res = settingsRedirect(result);
  res.cookies.set(STATE_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/google", maxAge: 0 });
  return res;
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  let ctx;
  try {
    ctx = await requireRole("viewer");
  } catch {
    return done("signed-out");
  }
  const cookie = request.cookies.get(STATE_COOKIE)?.value ?? "";
  const [state, userId] = cookie.split(".");
  if (!state || state !== url.searchParams.get("state") || userId !== ctx.userId) return done("expired");
  if (url.searchParams.get("error")) return done("cancelled");
  const code = url.searchParams.get("code");
  if (!code) return done("failed");

  const cfg = await configFor(ctx.accountId);
  if (!cfg.configured) return done("not-configured");
  let tokens;
  try {
    tokens = await exchangeCode(cfg, code);
  } catch {
    return done("failed");
  }
  if (!hasDriveScope(tokens.scope)) {
    await revokeToken(tokens.accessToken);
    return done("no-drive");
  }
  if (!tokens.refreshToken) return done("failed");
  const email = await googleEmail(tokens.accessToken);
  if (!email) return done("failed");

  const now = new Date().toISOString();
  const { error } = await supabaseAdmin()
    .from("google_connections")
    .upsert(
      {
        account_id: ctx.accountId,
        user_id: ctx.userId,
        google_email: email,
        scopes: tokens.scope.slice(0, 1000),
        refresh_token_enc: googleCrypto.encrypt(tokens.refreshToken),
        access_token_enc: googleCrypto.encrypt(tokens.accessToken),
        access_expires_at: tokens.expiresAt.toISOString(),
        status: "active",
        last_error: null,
        updated_at: now,
      },
      { onConflict: "user_id" },
    );
  if (error) {
    await revokeToken(tokens.refreshToken);
    return done(isGoogleSchemaMissing(error) ? "not-ready" : "failed");
  }
  return done("connected");
}
