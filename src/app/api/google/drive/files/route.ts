// GET /api/google/drive/files  -> the latest files the CRM made in my Drive (sheets, uploads, folders excluded).
// drive.file scope: Google only returns files this app created or opened.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { googleApi } from "@/lib/google/connection";
import { folderUrl } from "@/lib/google/drive";
import { accessFor, googleErrorResponse } from "@/lib/google/server";

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  modifiedTime: string;
  size?: string;
}

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    try {
      const { access } = await accessFor(ctx.userId);
      const q = encodeURIComponent("trashed = false and mimeType != 'application/vnd.google-apps.folder'");
      const data = await googleApi<{ files?: DriveFile[] }>(
        access.token,
        `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=40&fields=files(id,name,mimeType,webViewLink,modifiedTime,size)`,
      );
      return NextResponse.json({
        files: (data.files ?? []).map((f) => ({
          id: f.id,
          name: f.name,
          kind: f.mimeType === "application/vnd.google-apps.spreadsheet" ? "sheet" : "file",
          url: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view`,
          modified: f.modifiedTime,
          size: f.size ? Number(f.size) : null,
        })),
        folderUrl: access.driveFolderId ? folderUrl(access.driveFolderId) : null,
      });
    } catch (err) {
      return googleErrorResponse(err, "list your Drive files");
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
