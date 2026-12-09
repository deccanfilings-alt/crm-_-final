// POST /api/google/drive/folder  { jobId? }  -> my Drive folder for that job (created if needed),
// or my "DF CRM" folder without a job.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/billing/api";
import { ensureRootFolder, folderUrl } from "@/lib/google/drive";
import { jobFolder } from "@/lib/google/job-folder";
import { accessFor, googleErrorResponse } from "@/lib/google/server";

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const body = (await request.json().catch(() => ({}))) as { jobId?: unknown };
    const jobId = typeof body.jobId === "string" ? body.jobId : null;
    if (jobId && !UUID_RE.test(jobId)) return NextResponse.json({ error: "Invalid job" }, { status: 400 });
    try {
      const { access, saveFolderId } = await accessFor(ctx.userId);
      const id = jobId ? await jobFolder(ctx.supabase, ctx.accountId, jobId, access, saveFolderId) : await ensureRootFolder(access, saveFolderId);
      if (!id) return NextResponse.json({ error: "Job not found" }, { status: 404 });
      return NextResponse.json({ ok: true, url: folderUrl(id) });
    } catch (err) {
      return googleErrorResponse(err, "open the Drive folder");
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
