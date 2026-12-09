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

/** One mailbox to read: the firm one from the environment, or one a staff member connected. */
export interface MailboxSpec {
  accountId: string;
  address: string; // lower-case; also the sync-state key
  host: string;
  port: number;
  user: string;
  pass: string;
  mailboxId: string | null; // email_mailboxes.id (null for the environment mailbox)
  viaUserId: string | null; // whose mailbox it is
}

export interface MailboxResult {
  address: string;
  ok: boolean;
  error?: string;
  folders: FolderResult[];
}

export interface SyncResult {
  ok: boolean;
  skipped?: string;
  mailboxes: MailboxResult[];
}

const RUN_BUDGET_MS = 100_000; // stop starting new mailboxes after this

/** IMAP server for an address: Gmail, else the Hostinger default. */
export function imapServerFor(address: string, env: Env = process.env): { provider: "gmail" | "hostinger"; host: string; port: number } {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  if (domain === "gmail.com" || domain === "googlemail.com") return { provider: "gmail", host: "imap.gmail.com", port: 993 };
  return { provider: "hostinger", host: env.EMAIL_DEFAULT_IMAP_HOST?.trim() || "imap.hostinger.com", port: 993 };
}

/** "Wrong password" vs anything else, in words staff understand. Never includes the password. */
export function describeImapError(err: unknown, provider: string): { auth: boolean; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const auth =
    !!(err as { authenticationFailed?: boolean })?.authenticationFailed || /authenticat|login|credentials|AUTHENTICATIONFAILED/i.test(raw);
  if (auth) {
    return {
      auth: true,
      message:
        provider === "gmail"
          ? "Gmail rejected the login. Use a Google App Password (Google Account → Security → 2-Step Verification → App passwords), not the normal password."
          : "The mailbox rejected the login. Check the email address and password.",
    };
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|timeout/i.test(raw)) return { auth: false, message: "Couldn't reach the mail server. Try again in a few minutes." };
  return { auth: false, message: `Mail server error: ${raw.slice(0, 160)}` };
}

function newClient(spec: Pick<MailboxSpec, "host" | "port" | "user" | "pass">): ImapFlow {
  return new ImapFlow({
    host: spec.host,
    port: spec.port,
    secure: spec.port === 993,
    auth: { user: spec.user, pass: spec.pass },
    logger: false,
    connectionTimeout: 20_000,
    socketTimeout: 120_000,
  });
}

async function closeClient(client: ImapFlow) {
  try {
    await client.logout();
  } catch {
    client.close();
  }
}

/** Log in and out once, to check a mailbox before saving it. */
export async function testMailboxLogin(spec: Pick<MailboxSpec, "host" | "port" | "user" | "pass">): Promise<void> {
  const client = newClient(spec);
  try {
    await client.connect();
  } finally {
    await closeClient(client);
  }
}

/** The environment mailbox (SMTP/IMAP settings), if set up. */
function envMailbox(env: Env): MailboxSpec | null {
  const cfg = inboxConfig(env);
  if (!cfg.configured) return null;
  return {
    accountId: cfg.accountId,
    address: cfg.user.toLowerCase(),
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    pass: cfg.pass,
    mailboxId: null,
    viaUserId: null,
  };
}

type MailboxRow = {
  id: string;
  account_id: string;
  user_id: string;
  email_address: string;
  imap_host: string;
  imap_port: number;
  secret_enc: string;
  last_sync_at: string | null;
};

/** Connected mailboxes still active and whose owner is still in the account, least recently synced first. */
async function connectedMailboxes(admin: SupabaseClient, decrypt: (s: string) => string): Promise<MailboxSpec[]> {
  const { data, error } = await admin
    .from("email_mailboxes")
    .select("id, account_id, user_id, email_address, imap_host, imap_port, secret_enc, last_sync_at")
    .eq("status", "active")
    .order("last_sync_at", { ascending: true, nullsFirst: true })
    .limit(200);
  if (error) throw new Error(`mailboxes: ${error.message}`);
  const rows = (data ?? []) as MailboxRow[];
  if (!rows.length) return [];
  const { data: members } = await admin
    .from("profiles")
    .select("user_id, account_id")
    .in("user_id", [...new Set(rows.map((r) => r.user_id))]);
  const memberOf = new Map((members ?? []).map((m) => [m.user_id as string, m.account_id as string]));
  const out: MailboxSpec[] = [];
  for (const r of rows) {
    if (memberOf.get(r.user_id) !== r.account_id) continue; // left the account
    let pass: string;
    try {
      pass = decrypt(r.secret_enc);
    } catch {
      await markMailbox(admin, r.id, { status: "error", last_error: "Saved password can't be read: connect the mailbox again." });
      continue;
    }
    out.push({
      accountId: r.account_id,
      address: r.email_address,
      host: r.imap_host,
      port: r.imap_port,
      user: r.email_address,
      pass,
      mailboxId: r.id,
      viaUserId: r.user_id,
    });
  }
  return out;
}

async function markMailbox(admin: SupabaseClient, id: string, patch: Record<string, unknown>) {
  await admin
    .from("email_mailboxes")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
}

let running = false;

/**
 * One sync pass over every mailbox. Safe to call often: overlapping calls in
 * this process are skipped. `decrypt` opens saved passwords (ENCRYPTION_KEY).
 */
export async function syncInbox(
  admin: SupabaseClient,
  decrypt: (s: string) => string,
  env: Env = process.env,
): Promise<SyncResult> {
  if (env.EMAIL_SYNC === "off") return { ok: true, skipped: "EMAIL_SYNC=off", mailboxes: [] };
  if (running) return { ok: true, skipped: "already running", mailboxes: [] };
  running = true;
  try {
    // Before 097 there's nothing to read from or write to.
    const probe = await admin.from("email_sync_state").select("folder").limit(1);
    if (probe.error) {
      if (isEmailSchemaMissing(probe.error)) return { ok: true, skipped: "migration 097 not applied", mailboxes: [] };
      return { ok: false, skipped: "CRM database is not reachable", mailboxes: [] };
    }

    const specs: MailboxSpec[] = [];
    const fromEnv = envMailbox(env);
    const connected = await connectedMailboxes(admin, decrypt);
    if (fromEnv && !connected.some((c) => c.accountId === fromEnv.accountId && c.address === fromEnv.address)) specs.push(fromEnv);
    specs.push(...connected);
    if (!specs.length) return { ok: true, skipped: "no mailboxes connected", mailboxes: [] };

    // The firm's own addresses never count as a client.
    const own = new Map<string, string[]>();
    for (const s of specs) own.set(s.accountId, [...(own.get(s.accountId) ?? []), s.address]);
    const indexes = new Map<string, ContactIndex>();

    const started = Date.now();
    const results: MailboxResult[] = [];
    for (const spec of specs) {
      if (Date.now() - started > RUN_BUDGET_MS) break; // the rest go first next run
      let index = indexes.get(spec.accountId);
      if (!index) {
        index = await loadContactIndex(admin, spec.accountId, own.get(spec.accountId) ?? []);
        indexes.set(spec.accountId, index);
      }
      results.push(await syncMailbox(admin, spec, index));
    }
    return { ok: results.every((r) => r.ok), mailboxes: results };
  } finally {
    running = false;
  }
}

async function syncMailbox(admin: SupabaseClient, spec: MailboxSpec, index: ContactIndex): Promise<MailboxResult> {
  const client = newClient(spec);
  const provider = imapServerFor(spec.address).provider;
  try {
    await client.connect();
    const list = await client.list();
    const inbox = list.find((f) => f.path.toUpperCase() === "INBOX");
    const sent =
      list.find((f) => f.specialUse === "\\Sent") ?? list.find((f) => /^(inbox[./])?sent( items| messages)?$/i.test(f.path));
    const folders: { path: string; direction: "in" | "out" }[] = [];
    if (inbox) folders.push({ path: inbox.path, direction: "in" });
    if (sent && !SKIP_SPECIAL.has(sent.specialUse ?? "")) folders.push({ path: sent.path, direction: "out" });

    const out: FolderResult[] = [];
    for (const f of folders) out.push(await syncFolder(admin, client, spec, f.path, f.direction, index));
    if (spec.mailboxId) await markMailbox(admin, spec.mailboxId, { last_sync_at: new Date().toISOString(), last_error: null });
    return { address: spec.address, ok: true, folders: out };
  } catch (err) {
    const { auth, message } = describeImapError(err, provider);
    console.error(`[email-sync] ${spec.address}: ${message}`);
    if (spec.mailboxId) {
      // A rejected login stops until the person reconnects (repeated bad logins can lock the mailbox).
      await markMailbox(admin, spec.mailboxId, { last_error: message, ...(auth ? { status: "error" } : {}) });
    }
    return { address: spec.address, ok: false, error: message, folders: [] };
  } finally {
    await closeClient(client);
  }
}

async function syncFolder(
  admin: SupabaseClient,
  client: ImapFlow,
  spec: MailboxSpec,
  folder: string,
  direction: "in" | "out",
  index: ContactIndex,
): Promise<FolderResult> {
  const { accountId, address: mailbox } = spec;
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
        saved += await storeMessage(admin, client, spec, folder, direction, m, contactIds);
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
  spec: MailboxSpec,
  folder: string,
  direction: "in" | "out",
  head: FetchMessageObject,
  contactIds: string[],
): Promise<number> {
  const { accountId, address: mailbox } = spec;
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
    mailbox_id: spec.mailboxId,
    via_user_id: spec.viaUserId,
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
