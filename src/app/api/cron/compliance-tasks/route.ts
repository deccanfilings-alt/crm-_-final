// Daily: make compliance tasks for every account (docs/work-assignment.md,
// "Compliance calendar"). Runs from the in-app scheduler (vercel.json) once
// CRON_SECRET is set; until then use Tasks -> Compliance -> "Make tasks now".
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { alertUnassigned } from "@/lib/compliance/alerts";
import { runComplianceTasks } from "@/lib/compliance/generate";

export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;
  try {
    const db = supabaseAdmin();
    const run = await runComplianceTasks(db, { today: todayIST() });
    // Filings nobody could be given: tell the owner and Team Leaders.
    const alerted = await alertUnassigned(db, run.unassigned);
    return NextResponse.json({ ready: run.ready, created: run.created, already: run.already, unassigned: run.unassigned.length, alerted });
  } catch (err) {
    console.error("[cron/compliance-tasks]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
