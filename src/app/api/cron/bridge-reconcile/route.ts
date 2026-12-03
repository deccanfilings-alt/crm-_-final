// Nightly check (bridge plan 5.2): website order items changed in the
// last 48 hours vs their CRM jobs. Differences are flagged on the job
// and in one summary task for the account owner; nothing is auto-fixed.
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { loadBridgeContext } from "@/lib/bridge/account";
import { websiteConfig } from "@/lib/bridge/website-client";
import { fetchWebsiteItems, reconcile } from "@/lib/bridge/website-orders";
import { supabaseAdmin } from "@/lib/flows/admin-client";

const WINDOW_MS = 48 * 60 * 60 * 1000;

async function handle(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;

  const cfg = websiteConfig();
  if (!cfg) return NextResponse.json({ ok: true, skipped: "CRM -> website is not configured" });
  const loaded = await loadBridgeContext(supabaseAdmin());
  if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 503 });

  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const fetched = await fetchWebsiteItems(cfg, since);
  if (!fetched.ok) {
    console.error("[bridge-reconcile] website read failed:", fetched.error);
    return NextResponse.json({ ok: false, error: fetched.error }, { status: 502 });
  }
  try {
    const summary = await reconcile(loaded.ctx, fetched.items);
    console.log(
      `[bridge-reconcile] checked ${summary.checked}, out of sync ${summary.out_of_sync}, missing ${summary.missing_jobs}`,
    );
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[bridge-reconcile] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "reconcile failed" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
