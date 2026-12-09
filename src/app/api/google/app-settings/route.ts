// Owners and Team Leaders. The CRM's Google sign-in key (one for the whole CRM, from Google Cloud Console).
// GET    -> { clientId, hasSecret, source, redirectUri }   (the secret is never returned)
// PUT    { clientId, clientSecret }   save (secret stored encrypted)
// DELETE remove (falls back to GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the environment, if set)
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { isGoogleSchemaMissing } from "@/lib/google/connection";
import { googleConfig, isValidClientId, isValidClientSecret } from "@/lib/google/oauth";
import { configFor, googleCrypto } from "@/lib/google/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

const NOT_READY = { error: "Google isn't switched on yet (migration 098)." };

export async function GET() {
  try {
    const ctx = await requireRole("admin");
    // Read with the server client: the table's own policy is owner-only, the role check above lets TLs in.
    const { data, error } = await supabaseAdmin()
      .from("google_app_settings")
      .select("client_id, updated_at")
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (error && isGoogleSchemaMissing(error)) return NextResponse.json({ ...NOT_READY, ready: false });
    const cfg = await configFor(ctx.accountId);
    return NextResponse.json({
      ready: true,
      clientId: (data?.client_id as string) ?? null,
      updatedAt: data?.updated_at ?? null,
      source: cfg.source,
      redirectUri: googleConfig().redirectUri,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const limit = checkRateLimit(`google:app-settings:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => ({}))) as { clientId?: unknown; clientSecret?: unknown };
    const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
    const clientSecret = typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";
    if (!isValidClientId(clientId)) {
      return NextResponse.json({ error: "The Client ID should end with .apps.googleusercontent.com" }, { status: 400 });
    }
    if (!isValidClientSecret(clientSecret)) {
      return NextResponse.json({ error: "That doesn't look like a Google client secret (it usually starts with GOCSPX-)." }, { status: 400 });
    }
    let secretEnc: string;
    try {
      secretEnc = googleCrypto.encrypt(clientSecret);
    } catch {
      return NextResponse.json({ error: "The server can't store secrets yet (ENCRYPTION_KEY)." }, { status: 503 });
    }
    const { error } = await supabaseAdmin()
      .from("google_app_settings")
      .upsert(
        { account_id: ctx.accountId, client_id: clientId, client_secret_enc: secretEnc, updated_by: ctx.userId, updated_at: new Date().toISOString() },
        { onConflict: "account_id" },
      );
    if (error) {
      if (isGoogleSchemaMissing(error)) return NextResponse.json(NOT_READY, { status: 503 });
      return NextResponse.json({ error: "Couldn't save the Google key" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole("admin");
    const { error } = await supabaseAdmin().from("google_app_settings").delete().eq("account_id", ctx.accountId);
    if (error && !isGoogleSchemaMissing(error)) return NextResponse.json({ error: "Couldn't remove the Google key" }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
