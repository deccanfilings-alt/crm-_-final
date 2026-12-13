// Daily: make compliance tasks for every account (docs/work-assignment.md,
// "Compliance calendar"). Runs from the in-app scheduler (vercel.json) once
// CRON_SECRET is set; until then use Tasks -> Compliance -> "Make tasks now".
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { todayIST } from "@/lib/dates";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { runComplianceTasks } from "@/lib/compliance/generate";

export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;
  try {
    const run = await runComplianceTasks(supabaseAdmin(), { today: todayIST() });
    return NextResponse.json({ ready: run.ready, created: run.created, already: run.already, unassigned: run.unassigned.length });
  } catch (err) {
    console.error("[cron/compliance-tasks]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
