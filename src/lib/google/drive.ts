// Files in the person's own Drive, under "DF CRM" (docs/google.md).
// drive.file scope: the CRM only sees folders and files it created.
import { googleApi } from "./connection";

export const ROOT_FOLDER = "DF CRM";
const FOLDER = "application/vnd.google-apps.folder";
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** A Drive name without slashes or control characters. */
export function safeName(raw: string, fallback = "Untitled"): string {
  const s = raw.replace(/[\u0000-\u001f/\\]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return s || fallback;
}

/** "DF CRM" in My Drive; recreated if it was deleted. Saves its id. */
export async function ensureRootFolder(
  access: { token: string; driveFolderId: string | null },
  saveFolderId: (id: string) => Promise<void>,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (access.driveFolderId) {
    try {
      const f = await googleApi<{ id: string; trashed?: boolean }>(
        access.token,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(access.driveFolderId)}?fields=id,trashed`,
        {},
        fetchImpl,
      );
      if (f.id && !f.trashed) return f.id;
    } catch {
      /* gone: make a new one */
    }
  }
  const made = await googleApi<{ id: string }>(
    access.token,
    "https://www.googleapis.com/drive/v3/files?fields=id",
    { method: "POST", body: JSON.stringify({ name: ROOT_FOLDER, mimeType: FOLDER }) },
    fetchImpl,
  );
  await saveFolderId(made.id);
  access.driveFolderId = made.id;
  return made.id;
}

/** A sub-folder by name (created if missing). */
export async function ensureChildFolder(token: string, parentId: string, name: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const n = safeName(name);
  const q = `name = '${n.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType = '${FOLDER}' and trashed = false`;
  const found = await googleApi<{ files: { id: string }[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`,
    {},
    fetchImpl,
  );
  if (found.files?.[0]?.id) return found.files[0].id;
  const made = await googleApi<{ id: string }>(
    token,
    "https://www.googleapis.com/drive/v3/files?fields=id",
    { method: "POST", body: JSON.stringify({ name: n, mimeType: FOLDER, parents: [parentId] }) },
    fetchImpl,
  );
  return made.id;
}

export async function moveIntoFolder(token: string, fileId: string, folderId: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const f = await googleApi<{ parents?: string[] }>(token, `https://www.googleapis.com/drive/v3/files/${fileId}?fields=parents`, {}, fetchImpl);
  const remove = (f.parents ?? []).filter((p) => p !== folderId).join(",");
  await googleApi(
    token,
    `https://www.googleapis.com/drive/v3/files/${fileId}?addParents=${folderId}${remove ? `&removeParents=${remove}` : ""}&fields=id`,
    { method: "PATCH", body: JSON.stringify({}) },
    fetchImpl,
  );
}

/** Upload bytes into a folder (resumable upload, one PUT). */
export async function uploadFile(
  token: string,
  folderId: string,
  name: string,
  mimeType: string,
  bytes: ArrayBuffer,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; url: string }> {
  const start = await fetchImpl("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": mimeType || "application/octet-stream",
      "x-upload-content-length": String(bytes.byteLength),
    },
    body: JSON.stringify({ name: safeName(name, "file"), parents: [folderId] }),
  });
  const session = start.headers.get("location");
  if (!start.ok || !session) throw new Error(`Google Drive didn't accept the upload (HTTP ${start.status})`);
  const put = await fetchImpl(session, {
    method: "PUT",
    headers: { "content-type": mimeType || "application/octet-stream" },
    body: bytes,
  });
  const data = (await put.json().catch(() => ({}))) as { id?: string; webViewLink?: string };
  if (!put.ok || !data.id) throw new Error(`Google Drive upload failed (HTTP ${put.status})`);
  return { id: data.id, url: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view` };
}

export function folderUrl(id: string): string {
  return `https://drive.google.com/drive/folders/${id}`;
}
