import { NextResponse } from "next/server";

import { isValidBearer } from "./bearer";

/**
 * Same rule as the existing cron routes: in production CRON_SECRET must be
 * set and sent as `Authorization: Bearer <secret>`; elsewhere it's checked
 * only when set. Returns the error response, or null to go ahead.
 */
export function verifyCronRequest(request: Request, env: Record<string, string | undefined> = process.env): NextResponse | null {
  const secret = env.CRON_SECRET;
  if (env.NODE_ENV === "production" && !secret) {
    return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  }
  if (secret && !isValidBearer(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
