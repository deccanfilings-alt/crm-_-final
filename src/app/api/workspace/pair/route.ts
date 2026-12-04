// POST /api/workspace/pair  (signed-in user)
// A one-time code (valid 10 minutes) to type into the Workspace app.
// Returns { code: "ABCD-EFGH", expires_at }. Only the hash is stored.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { workspaceDbError } from "@/lib/workspace/http";
import { PAIRING_TTL_MS, newPairingCode, sha256 } from "@/lib/workspace/tokens";

export async function POST() {
  try {
    const ctx = await requireRole("viewer");
    const rl = checkRateLimit(`workspace-pair:${ctx.userId}`, { limit: 5, windowMs: 10 * 60_000 });
    if (!rl.success) return rateLimitResponse(rl);

    const code = newPairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    const { error } = await supabaseAdmin().from("workspace_pairing_codes").insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      code_hash: sha256(code),
      expires_at: expiresAt,
    });
    if (error) return workspaceDbError(error, "create a pairing code");
    return NextResponse.json({ code, expires_at: expiresAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
