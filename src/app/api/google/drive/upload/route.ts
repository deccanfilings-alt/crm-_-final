// POST /api/google/drive/upload  multipart: file, jobId?  -> saved in my Drive
// (the job's folder, or "DF CRM" without a job). Convenience only: the
// firm's copy of client files belongs on the in-house server.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { UUID_RE } from "@/lib/billing/api";
import { ensureRootFolder, folderUrl, MAX_UPLOAD_BYTES, uploadFile } from "@/lib/google/drive";
import { jobFolder } from "@/lib/google/job-folder";
import { accessFor, googleErrorResponse } from "@/lib/google/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const limit = checkRateLimit(`google:upload:${ctx.userId}`, { limit: 30, windowMs: 60_000 });
    if (!limit.success) return rateLimitResponse(limit);

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file" }, { status: 400 });
    if (file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "Files up to 25 MB" }, { status: 413 });
    const jobIdRaw = form?.get("jobId");
    const jobId = typeof jobIdRaw === "string" && jobIdRaw ? jobIdRaw : null;
    if (jobId && !UUID_RE.test(jobId)) return NextResponse.json({ error: "Invalid job" }, { status: 400 });

    try {
      const { access, saveFolderId } = await accessFor(ctx.userId);
      const folder = jobId ? await jobFolder(ctx.supabase, ctx.accountId, jobId, access, saveFolderId) : await ensureRootFolder(access, saveFolderId);
      if (!folder) return NextResponse.json({ error: "Job not found" }, { status: 404 });
      const saved = await uploadFile(access.token, folder, file.name, file.type, await file.arrayBuffer());
      return NextResponse.json({ ok: true, url: saved.url, folderUrl: folderUrl(folder) });
    } catch (err) {
      return googleErrorResponse(err, "save to Google Drive");
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
