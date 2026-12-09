// ============================================================
// Read the firm's mailbox over IMAP and keep client emails on contacts
// (migration 097, docs/email.md). Called by /api/cron/email-sync.
//
//   IMAP_HOST  default: SMTP_HOST with "smtp." -> "imap." (smtp.hostinger.com -> imap.hostinger.com)
//   IMAP_PORT  default 993 (TLS)
//   IMAP_USER / IMAP_PASS  default: SMTP_USER / SMTP_PASS (same mailbox)
//   EMAIL_ACCOUNT_ID  CRM account the mailbox belongs to (default BRIDGE_ACCOUNT_ID)
//   EMAIL_SYNC=off    stops the sync
//
// Only messages from a contact (Inbox) or to/cc a contact (Sent) are kept.
// Plain text only; attachment names and sizes, never the files.
// The first run looks back FIRST_RUN_DAYS days; after that only new mail.
// Server-only. The password is never logged.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";

import {
  isEmailSchemaMissing,
  loadContactIndex,
  matchContacts,
  normalizeEmail,
  snippetOf,
  toStoredBody,
  type ContactIndex,
} from "./contact-emails";

type Env = Record<string, string | undefined>;

const FIRST_RUN_DAYS = 30;
const MAX_SCAN = 1000; // envelopes looked at per folder per run
const MAX_SAVE = 60; // full messages downloaded per folder per run
const SOURCE_MAX_BYTES = 1_500_000; // enough for the text; attachments are cut off
const SKIP_SPECIAL = new Set(["\\Trash", "\\Junk", "\\Drafts", "\\All", "\\Archive", "\\Flagged"]);

export interface InboxConfig {
  configured: boolean;
  missing: string[];
  host: string;
  port: number;
  user: string;
  pass: string;
  accountId: string;
}

export function inboxConfig(env: Env = process.env): InboxConfig {
  const smtpHost = env.SMTP_HOST?.trim() || "";
  const host = env.IMAP_HOST?.trim() || (smtpHost.startsWith("smtp.") ? `imap.${smtpHost.slice(5)}` : "");
  const user = env.IMAP_USER?.trim() || env.SMTP_USER?.trim() || "";
  const pass = env.IMAP_PASS || env.SMTP_PASS || "";
  const accountId = env.EMAIL_ACCOUNT_ID?.trim() || env.BRIDGE_ACCOUNT_ID?.trim() || "";
  const missing = [
    !host && "IMAP_HOST (or SMTP_HOST=smtp.hostinger.com)",
    !user && "IMAP_USER (or SMTP_USER)",
    !pass && "IMAP_PASS (or SMTP_PASS)",
    !accountId && "EMAIL_ACCOUNT_ID (or BRIDGE_ACCOUNT_ID)",
  ].filter(Boolean) as string[];
  return {
    configured: missing.length === 0 && env.EMAIL_SYNC !== "off",
    missing,
    host,
    port: Number(env.IMAP_PORT) || 993,
    user,
    pass,
    accountId,
  };
}

export interface Attachment {
  name: string;
  size: number | null;
  type: string;
}

/** Attachment names from the IMAP body structure (no download needed). */
export function attachmentsOf(node: MessageStructureObject | undefined, out: Attachment[] = []): Attachment[] {
  if (!node) return out;
  const name =
    node.dispositionParameters?.filename || node.parameters?.name || (node.disposition === "attachment" ? "attachment" : "");
  if (name && !node.childNodes?.length && (node.disposition === "attachment" || !node.type.startsWith("text/"))) {
    out.push({ name: String(name).slice(0, 200), size: node.size ?? null, type: node.type });
  }
  for (const c of node.childNodes ?? []) attachmentsOf(c, out);
  return out.slice(0, 30);
}

/** Which contacts a message belongs to: the sender for Inbox, recipients for Sent. */
export function contactsFor(index: ContactIndex, msg: FetchMessageObject, direction: "in" | "out"): string[] {
  const env = msg.envelope;
  if (!env) return [];
  const addrs = direction === "in" ? (env.from ?? []) : [...(env.to ?? []), ...(env.cc ?? [])];
  return matchContacts(
    index,
    addrs.map((a) => a.address),
  );
}

export interface FolderResult {
  folder: string;
  direction: "in" | "out";
  scanned: number;
  saved: number;
  more: boolean;
}

export interface SyncResult {
  ok: boolean;
  skipped?: string;
  error?: string;
  folders: FolderResult[];
}

let running = false;

/** One sync pass. Safe to call often: overlapping calls in this process are skipped. */
export async function syncInbox(admin: SupabaseClient, env: Env = process.env): Promise<SyncResult> {
  const cfg = inboxConfig(env);
  if (env.EMAIL_SYNC === "off") return { ok: true, skipped: "EMAIL_SYNC=off", folders: [] };
  if (!cfg.configured) return { ok: true, skipped: `not set up: ${cfg.missing.join(", ")}`, folders: [] };
  if (running) return { ok: true, skipped: "already running", folders: [] };
  running = true;

  const mailbox = cfg.user.toLowerCase();
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 993,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
    connectionTimeout: 20_000,
    socketTimeout: 120_000,
  });

  try {
    // Before 097 there's nothing to write to.
    const probe = await admin.from("email_sync_state").select("folder").limit(1);
    if (probe.error) {
      if (isEmailSchemaMissing(probe.error)) return { ok: true, skipped: "migration 097 not applied", folders: [] };
      return { ok: false, error: "CRM database is not reachable", folders: [] };
    }

    const index = await loadContactIndex(admin, cfg.accountId, [cfg.user]);
    await client.connect();

    const list = await client.list();
    const inbox = list.find((f) => f.path.toUpperCase() === "INBOX");
    const sent =
      list.find((f) => f.specialUse === "\\Sent") ??
      list.find((f) => /^(inbox[./])?sent( items| messages)?$/i.test(f.path));
    const folders: { path: string; direction: "in" | "out" }[] = [];
    if (inbox) folders.push({ path: inbox.path, direction: "in" });
    if (sent && !SKIP_SPECIAL.has(sent.specialUse ?? "")) folders.push({ path: sent.path, direction: "out" });

    const results: FolderResult[] = [];
    for (const f of folders) {
      results.push(await syncFolder(admin, client, cfg.accountId, mailbox, f.path, f.direction, index));
    }
    return { ok: true, folders: results };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const auth = /authenticat|login|credentials/i.test(raw) || (err as { authenticationFailed?: boolean })?.authenticationFailed;
    const error = auth ? "The mailbox rejected the login: check IMAP_USER / IMAP_PASS" : `IMAP error: ${raw.slice(0, 200)}`;
    console.error("[email-sync]", error);
    await admin
      .from("email_sync_state")
      .update({ last_error: error, last_run_at: new Date().toISOString() })
      .eq("account_id", cfg.accountId)
      .eq("mailbox", mailbox);
    return { ok: false, error, folders: [] };
  } finally {
    running = false;
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

async function syncFolder(
  admin: SupabaseClient,
  client: ImapFlow,
  accountId: string,
  mailbox: string,
  folder: string,
  direction: "in" | "out",
  index: ContactIndex,
): Promise<FolderResult> {
  const lock = await client.getMailboxLock(folder, { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box) throw new Error(`can't open ${folder}`);
    const uidValidity = String(box.uidValidity);

    const { data: state } = await admin
      .from("email_sync_state")
      .select("uid_validity, last_uid")
      .eq("account_id", accountId)
      .eq("mailbox", mailbox)
      .eq("folder", folder)
      .maybeSingle();
    // A new UIDVALIDITY means the server renumbered the folder: start again (rows are deduplicated).
    const lastUid = state && state.uid_validity === uidValidity ? Number(state.last_uid) : 0;

    let uids: number[];
    if (lastUid > 0) {
      const found = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
      uids = (found || []).filter((u) => u > lastUid);
    } else {
      const since = new Date(Date.now() - FIRST_RUN_DAYS * 24 * 60 * 60 * 1000);
      uids = (await client.search({ since }, { uid: true })) || [];
    }
    uids.sort((a, b) => a - b);
    const batch = uids.slice(0, MAX_SCAN);

    // 1) Envelopes only, to see which messages involve a contact.
    const heads: FetchMessageObject[] = [];
    if (batch.length) {
      for await (const m of client.fetch(batch.join(","), { uid: true, envelope: true, bodyStructure: true, internalDate: true }, { uid: true })) {
        heads.push(m);
      }
    }
    heads.sort((a, b) => a.uid - b.uid);

    // 2) Download and store the matched ones, oldest first, up to MAX_SAVE.
    let saved = 0;
    let downloads = 0;
    let doneUpTo = lastUid;
    let more = uids.length > batch.length;
    for (const m of heads) {
      const contactIds = contactsFor(index, m, direction);
      if (contactIds.length) {
        if (downloads >= MAX_SAVE) {
          more = true;
          break;
        }
        downloads++;
        saved += await storeMessage(admin, client, accountId, mailbox, folder, direction, m, contactIds);
      }
      doneUpTo = Math.max(doneUpTo, m.uid);
    }
    if (!more && batch.length) doneUpTo = Math.max(doneUpTo, batch[batch.length - 1]);

    await admin.from("email_sync_state").upsert(
      {
        account_id: accountId,
        mailbox,
        folder,
        uid_validity: uidValidity,
        last_uid: doneUpTo,
        last_run_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "account_id,mailbox,folder" },
    );
    return { folder, direction, scanned: heads.length, saved, more };
  } finally {
    lock.release();
  }
}

async function storeMessage(
  admin: SupabaseClient,
  client: ImapFlow,
  accountId: string,
  mailbox: string,
  folder: string,
  direction: "in" | "out",
  head: FetchMessageObject,
  contactIds: string[],
): Promise<number> {
  const env = head.envelope;
  let text: string | null = null;
  try {
    const full = await client.fetchOne(String(head.uid), { source: { maxLength: SOURCE_MAX_BYTES } }, { uid: true });
    if (full && full.source) {
      const parsed = await simpleParser(full.source, { skipHtmlToText: false, skipImageLinks: true, skipTextLinks: true });
      text = parsed.text || null;
    }
  } catch (err) {
    console.warn(`[email-sync] couldn't read message ${head.uid} in ${folder}:`, err instanceof Error ? err.message : String(err));
  }
  const body = toStoredBody(text);
  const key = (env?.messageId?.trim() || `${mailbox}/${folder}/${head.uid}`).slice(0, 500);
  const sentAt = env?.date ?? head.internalDate ?? new Date();
  const from = env?.from?.[0];
  const rows = contactIds.map((contact_id) => ({
    account_id: accountId,
    contact_id,
    direction,
    source: "imap",
    message_key: key,
    mailbox,
    from_address: normalizeEmail(from?.address),
    from_name: from?.name?.slice(0, 200) || null,
    to_addresses: (env?.to ?? []).map((a) => normalizeEmail(a.address)).filter(Boolean),
    cc_addresses: (env?.cc ?? []).map((a) => normalizeEmail(a.address)).filter(Boolean),
    subject: env?.subject?.slice(0, 500) ?? null,
    snippet: snippetOf(body),
    body_text: body,
    attachments: attachmentsOf(head.bodyStructure),
    sent_at: new Date(sentAt).toISOString(),
  }));
  const { error } = await admin
    .from("contact_emails")
    .upsert(rows, { onConflict: "account_id,contact_id,message_key", ignoreDuplicates: true });
  if (error) throw new Error(`saving emails: ${error.message}`);
  return rows.length;
}
