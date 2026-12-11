// GET    /api/push   { publicKey }  the key browsers subscribe with (null = push not set up)
// POST   /api/push   { endpoint, keys: { p256dh, auth } }  turn on alerts in this browser
// DELETE /api/push   { endpoint }  turn them off here (also done on sign-out)
//                    { all: true } turn them off in every browser (sign out everywhere)
//
// push_subscriptions (migration 104) is only reachable with the service role,
// so this route checks who is signed in and saves the browser for them.
// A browser belongs to one person: if someone else signs in on it, it moves
// to them. docs/notifications.md.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { vapidPublicKey } from "@/lib/notifications/push";

const missingTable = (code?: string) => ["42P01", "PGRST205"].includes(code ?? "");

function parseEndpoint(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 1000) return null;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}

const key = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 200 && /^[A-Za-z0-9_\-=]+$/.test(v) ? v : null);

export async function GET() {
  try {
    await requireRole("viewer");
    return NextResponse.json({ publicKey: vapidPublicKey() });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    if (!vapidPublicKey()) return NextResponse.json({ error: "Push isn't set up" }, { status: 503 });
    const body = (await request.json().catch(() => null)) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    } | null;
    const endpoint = parseEndpoint(body?.endpoint);
    const p256dh = key(body?.keys?.p256dh);
    const auth = key(body?.keys?.auth);
    if (!endpoint || !p256dh || !auth) return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });

    const { error } = await supabaseAdmin()
      .from("push_subscriptions")
      .upsert(
        {
          user_id: ctx.userId,
          account_id: ctx.accountId,
          endpoint,
          p256dh,
          auth,
          user_agent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
      );
    if (error) {
      if (missingTable(error.code)) {
        return NextResponse.json({ error: "Alerts with the CRM closed aren't set up yet (migration 104)." }, { status: 503 });
      }
      console.error("[push] browser not saved:", error.message);
      return NextResponse.json({ error: "Could not turn on alerts in this browser" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown; all?: unknown } | null;
    const all = body?.all === true;
    const endpoint = parseEndpoint(body?.endpoint);
    if (!all && !endpoint) return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
    let query = supabaseAdmin().from("push_subscriptions").delete().eq("user_id", ctx.userId);
    if (!all && endpoint) query = query.eq("endpoint", endpoint);
    const { error } = await query;
    if (error && !missingTable(error.code)) {
      console.error("[push] browser not removed:", error.message);
      return NextResponse.json({ error: "Could not turn off alerts in this browser" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
