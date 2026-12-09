// POST /api/google/sheets  { title, csv }  -> a new Google Sheet in my Drive ("DF CRM" folder).
// The CSV is what the person already sees in the CRM (the same data as the page's CSV export).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createSheet, MAX_CELLS, parseCsv, sheetTitle } from "@/lib/google/sheets";
import { accessFor, googleErrorResponse } from "@/lib/google/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const MAX_CSV_CHARS = 8_000_000;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const limit = checkRateLimit(`google:sheets:${ctx.userId}`, { limit: 10, windowMs: 60_000 });
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as { title?: unknown; csv?: unknown } | null;
    if (!body || typeof body.csv !== "string" || !body.csv.trim()) return NextResponse.json({ error: "Nothing to export" }, { status: 400 });
    if (body.csv.length > MAX_CSV_CHARS) return NextResponse.json({ error: "Too much data for one sheet. Narrow the filters." }, { status: 413 });
    const rows = parseCsv(body.csv);
    const cells = rows.reduce((n, r) => n + r.length, 0);
    if (cells > MAX_CELLS) return NextResponse.json({ error: "Too much data for one sheet. Narrow the filters." }, { status: 413 });

    try {
      const { access, saveFolderId } = await accessFor(ctx.userId);
      const sheet = await createSheet(access, sheetTitle(body.title), rows, saveFolderId);
      return NextResponse.json({ ok: true, url: sheet.url, rows: rows.length });
    } catch (err) {
      return googleErrorResponse(err, "create the Google Sheet");
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
