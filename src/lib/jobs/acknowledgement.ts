/**
 * Rules for filing acknowledgements (bucket job-acknowledgements,
 * migration 082). Pure, so the screen and the API share them.
 */

export const ACK_BUCKET = "job-acknowledgements";
export const ACK_MAX_BYTES = 10 * 1024 * 1024; // 10 MB, matches the bucket limit
export const ACK_ALLOWED_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};
// WEBP isn't accepted: the website only takes PDF, PNG or JPEG
// acknowledgements (docs/bridge-events.md §12.6).
export const MAX_ACK_NUMBER_LENGTH = 100;

export type AckFileCheck = { ok: true; ext: string } | { ok: false; error: string };

export function checkAckFile(file: { size: number; type: string }): AckFileCheck {
  const ext = ACK_ALLOWED_TYPES[file.type];
  if (!ext) return { ok: false, error: "The acknowledgement must be a PDF, JPG or PNG" };
  if (file.size <= 0) return { ok: false, error: "The file is empty" };
  if (file.size > ACK_MAX_BYTES) return { ok: false, error: "The acknowledgement must be 10 MB or smaller" };
  return { ok: true, ext };
}

/** Optional ack number: trimmed, capped, null when blank. */
export function cleanAckNumber(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "Acknowledgement number must be text" };
  const v = value.trim();
  if (!v) return { ok: true, value: null };
  if (v.length > MAX_ACK_NUMBER_LENGTH) {
    return { ok: false, error: `Acknowledgement number must be ${MAX_ACK_NUMBER_LENGTH} characters or fewer` };
  }
  return { ok: true, value: v };
}

/** Storage path: account-<account>/<job>/<timestamp>.<ext> */
export function ackObjectPath(accountId: string, jobId: string, ext: string, now: number = Date.now()): string {
  return `account-${accountId}/${jobId}/${now}-acknowledgement.${ext}`;
}
