// Delivers queued CRM -> website updates and retries failed ones
// (docs/bridge-events.md §12). Every minute via the scheduler; job
// changes are also delivered straight away without it.
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/auth/cron-auth";
import { runOutbox } from "@/lib/bridge/outbox-runner";

async function handle(request: Request) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;
  try {
    const summary = await runOutbox(50);
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[bridge-outbox] cron failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "outbox run failed" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
