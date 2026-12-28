// ============================================================
// Client emails on contacts (migration 097, docs/email.md).
// Pure helpers for matching addresses to contacts, plus logging
// emails the CRM itself sends (quotations, invoices). Server-only.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";

export const BODY_MAX = 60000;
const SNIPPET_MAX = 200;
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/** "  <A@X.com> " -> "a@x.com"; null if it isn't an address. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/^<|>$/g, "").toLowerCase();
  return EMAIL_RE.test(s) ? s : null;
}

/** contact email -> contact ids. A contact's email field may hold several addresses. */
export type ContactIndex = Map<string, string[]>;

export function buildContactIndex(rows: { id: string; email: string | null }[], exclude: string[] = []): ContactIndex {
  const skip = new Set(exclude.map((e) => normalizeEmail(e)).filter(Boolean) as string[]);
  const index: ContactIndex = new Map();
  for (const r of rows) {
    for (const part of (r.email ?? "").split(/[\s,;]+/)) {
      const e = normalizeEmail(part);
      if (!e || skip.has(e)) continue;
      const ids = index.get(e) ?? [];
      if (!ids.includes(r.id)) ids.push(r.id);
      index.set(e, ids);
    }
  }
  return index;
}

/** Contact ids for any of these addresses (no duplicates). */
export function matchContacts(index: ContactIndex, addresses: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const a of addresses) {
    const e = normalizeEmail(a);
    if (!e) continue;
    for (const id of index.get(e) ?? []) if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** Plain-text body as stored: tidy blank lines, capped. */
export function toStoredBody(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  if (!t) return null;
  const cut = "\n\n… (cut here: open the mailbox for the rest)";
  return t.length > BODY_MAX ? t.slice(0, BODY_MAX - cut.length) + cut : t;
}

/** One line for the list: first words of the body, without quoted replies. */
export function snippetOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const lines = text.split(/\r?\n/).filter((l) => !l.trimStart().startsWith(">"));
  const s = lines.join(" ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > SNIPPET_MAX ? `${s.slice(0, SNIPPET_MAX - 1)}…` : s;
}

/** Before migration 097 the table doesn't exist. */
export function isEmailSchemaMissing(err: { code?: string } | null | undefined): boolean {
  return !!err?.code && ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(err.code);
}

/** All contact emails of an account, as an index. */
export async function loadContactIndex(admin: SupabaseClient, accountId: string, exclude: string[] = []): Promise<ContactIndex> {
  const rows: { id: string; email: string | null }[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("contacts")
      .select("id, email")
      .eq("account_id", accountId)
      .not("email", "is", null)
      .neq("email", "")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`contacts: ${error.message}`);
    rows.push(...((data ?? []) as { id: string; email: string | null }[]));
    if (!data || data.length < PAGE) break;
  }
  return buildContactIndex(rows, exclude);
}

export interface SentEmailLog {
  accountId: string;
  userId: string | null;
  from: string;
  fromName?: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  messageId: string;
  /** Names and sizes only (the files themselves aren't kept). */
  attachments?: { name: string; size: number | null }[];
  /** Log it on these contacts too (the client it was written from), whatever their saved address. */
  contactIds?: string[];
}

/**
 * Log an email the CRM sent on every contact it went to. Never throws:
 * the email is already sent, so a failure here is only logged.
 */
export async function recordSentEmail(getAdmin: () => SupabaseClient, mail: SentEmailLog): Promise<number> {
  try {
    const admin = getAdmin();
    const recipients = [...mail.to, ...(mail.cc ?? [])];
    const index = await loadContactIndex(admin, mail.accountId, [mail.from]);
    const ids = [...new Set([...matchContacts(index, recipients), ...(mail.contactIds ?? [])])];
    if (!ids.length) return 0;
    const key = (mail.messageId || `crm:${Date.now()}:${Math.random().toString(36).slice(2)}`).slice(0, 500);
    const body = toStoredBody(mail.text);
    const rows = ids.map((contact_id) => ({
      account_id: mail.accountId,
      contact_id,
      direction: "out",
      source: "crm",
      message_key: key,
      mailbox: normalizeEmail(mail.from),
      from_address: normalizeEmail(mail.from),
      from_name: mail.fromName?.slice(0, 200) || null,
      to_addresses: mail.to.map((a) => normalizeEmail(a)).filter(Boolean),
      cc_addresses: (mail.cc ?? []).map((a) => normalizeEmail(a)).filter(Boolean),
      subject: mail.subject.slice(0, 500),
      snippet: snippetOf(body),
      body_text: body,
      ...(mail.attachments?.length ? { attachments: mail.attachments.slice(0, 50) } : {}),
      sent_at: new Date().toISOString(),
      created_by: mail.userId,
    }));
    const { error } = await admin
      .from("contact_emails")
      .upsert(rows, { onConflict: "account_id,contact_id,message_key", ignoreDuplicates: true });
    if (error) {
      if (!isEmailSchemaMissing(error)) console.warn("[email] sent, but not logged on the contact:", error.message);
      return 0;
    }
    return rows.length;
  } catch (err) {
    console.warn("[email] sent, but not logged on the contact:", err instanceof Error ? err.message : String(err));
    return 0;
  }
}
