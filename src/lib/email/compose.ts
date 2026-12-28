// Write email (docs/email.md, "Write email"): a plain message typed in the
// CRM, sent from the firm mailbox. Pure helpers, shared by the API and tests.

import { format } from "date-fns";

/** Up to 5 files, 8 MB in all (the site buffers at most 10 MB per request). */
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_MESSAGE_CHARS = 20_000;

/** Files that mail servers commonly block, or that could run code on the client's PC. */
const BLOCKED_EXT = /\.(exe|bat|cmd|com|scr|msi|js|vbs|ps1|jar|lnk|reg|hta|cpl)$/i;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The typed message as a plain text and a simple HTML email (line breaks kept, links clickable). */
export function buildMessageEmail(message: string): { html: string; text: string } {
  const text = message.replace(/\r\n/g, "\n").trim();
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1">$1</a>')
    .replace(/\n/g, "<br>");
  const html = `<!doctype html><html><body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${body}</div></body></html>`;
  return { html, text };
}

/** Why a set of files can't be sent, or null if they're fine. */
export function checkAttachments(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_ATTACHMENTS) return `Up to ${MAX_ATTACHMENTS} files per email`;
  const bad = files.find((f) => BLOCKED_EXT.test(f.name));
  if (bad) return `"${bad.name}" can't be sent: program files are blocked by mail servers`;
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_ATTACHMENT_BYTES) return `The files come to ${(total / 1024 / 1024).toFixed(1)} MB: the limit is 8 MB in all`;
  return null;
}

/** "Re: Your GST return" for a reply (no "Re: Re:"). */
export function replySubject(subject: string | null | undefined): string {
  const s = (subject ?? "").trim();
  if (!s) return "";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** The received email, quoted under a reply ("On 2 Jan 2027, 10:05 AM, Ravi <r@x.in> wrote:" and "> " lines). */
export function quoteEmail(
  r: { sent_at: string; from_name: string | null; from_address: string | null; snippet: string | null },
  body: string | null | undefined,
): string {
  const when = format(new Date(r.sent_at), "d MMM yyyy, h:mm a");
  const who = r.from_name ? `${r.from_name} <${r.from_address}>` : (r.from_address ?? "the client");
  const lines = (body || r.snippet || "").replace(/\r\n/g, "\n").split("\n").slice(0, 60).map((l) => `> ${l}`);
  return [`On ${when}, ${who} wrote:`, ...lines].join("\n");
}

/** File name safe for a mail header. */
export function cleanFileName(name: string): string {
  const s = name.replace(/[\r\n"\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
  return s || "attachment";
}
