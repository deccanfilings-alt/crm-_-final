// One-time import of existing website orders as jobs (bridge plan 5.1).
//   GET  /api/jobs/import?since=YYYY-MM-DD&include_completed=1   dry run: counts only
//   POST /api/jobs/import  { since, include_completed }           create the jobs
// Admins of the bridge account (BRIDGE_ACCOUNT_ID) only. Paid items
// only; items already in the CRM are left alone; completed items are
// skipped unless asked for (they'd arrive as "Filed", waiting for the
// acknowledgement, because a closed job needs the file on record).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { loadBridgeContext } from "@/lib/bridge/account";
import { websiteConfig } from "@/lib/bridge/website-client";
import { applyImport, existingJobKeys, fetchWebsiteItems, planImport } from "@/lib/bridge/website-orders";
import { supabaseAdmin } from "@/lib/flows/admin-client";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_SINCE = "2024-01-01";

async function prepare(since: unknown, includeCompleted: boolean) {
  const ctx = await requireRole("admin");
  const cfg = websiteConfig();
  if (!cfg) {
    return { error: NextResponse.json({ error: "The website connection isn't set up (WEBSITE_API_BASE_URL, CRM_TO_WEBSITE_SECRET)" }, { status: 503 }) };
  }
  const loaded = await loadBridgeContext(supabaseAdmin());
  if (!loaded.ok) return { error: NextResponse.json({ error: loaded.error }, { status: 503 }) };
  if (loaded.ctx.accountId !== ctx.accountId) {
    return { error: NextResponse.json({ error: "Website orders go to another account" }, { status: 403 }) };
  }
  const day = typeof since === "string" && DATE_RE.test(since) ? since : DEFAULT_SINCE;
  const fetched = await fetchWebsiteItems(cfg, `${day}T00:00:00+05:30`);
  if (!fetched.ok) {
    return { error: NextResponse.json({ error: `Couldn't read orders from the website: ${fetched.error}` }, { status: 502 }) };
  }
  const existing = await existingJobKeys(loaded.ctx.admin, loaded.ctx.accountId, fetched.items.map((i) => i.order_id));
  const plan = planImport(fetched.items, existing, { includeCompleted });
  return { bridge: loaded.ctx, plan, since: day };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const prepared = await prepare(url.searchParams.get("since"), url.searchParams.get("include_completed") === "1");
    if ("error" in prepared) return prepared.error;
    return NextResponse.json({
      dry_run: true,
      since: prepared.since,
      counts: prepared.plan.counts,
      sample: prepared.plan.rows.slice(0, 20).map((r) => ({
        order: r.item.order_number || r.item.order_id,
        service: r.item.service_name,
        website_status: r.item.status,
        stage: r.stage,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { since?: unknown; include_completed?: unknown };
    const prepared = await prepare(body.since, body.include_completed === true);
    if ("error" in prepared) return prepared.error;
    const result = await applyImport(prepared.bridge, prepared.plan);
    console.log(`[bridge-import] created ${result.created}, errors ${result.errors}`);
    return NextResponse.json({ since: prepared.since, counts: prepared.plan.counts, ...result });
  } catch (err) {
    return toErrorResponse(err);
  }
}
