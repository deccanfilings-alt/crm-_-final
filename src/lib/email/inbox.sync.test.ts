// Full sync pass against a fake IMAP server and a fake database.
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  logins: [] as string[],
  locks: [] as { path: string; readOnly?: boolean }[],
  folders: {} as Record<string, { uid: number; from: string; to: string[]; subject: string; text: string }[]>,
  failLogin: new Set<string>(),
}));

vi.mock("imapflow", () => {
  class ImapFlow {
    mailbox: { uidValidity: bigint } | false = false;
    private user: string;
    private open = "";
    constructor(opts: { auth: { user: string } }) {
      this.user = opts.auth.user;
    }
    async connect() {
      if (server.failLogin.has(this.user)) throw Object.assign(new Error("Authentication failed"), { authenticationFailed: true });
      server.logins.push(this.user);
    }
    async list() {
      return [{ path: "INBOX" }, { path: "[Gmail]/Sent Mail", specialUse: "\\Sent" }, { path: "[Gmail]/Trash", specialUse: "\\Trash" }];
    }
    async getMailboxLock(path: string, opts?: { readOnly?: boolean }) {
      server.locks.push({ path, readOnly: opts?.readOnly });
      this.open = path;
      this.mailbox = { uidValidity: 7n };
      return { release() {} };
    }
    private msgs() {
      return server.folders[`${this.user}|${this.open}`] ?? [];
    }
    async search(q: { uid?: string }) {
      const all = this.msgs().map((m) => m.uid);
      if (q.uid) {
        const from = Number(q.uid.split(":")[0]);
        const found = all.filter((u) => u >= from);
        return found.length ? found : all.slice(-1); // "N:*" always returns the newest
      }
      return all;
    }
    async *fetch(range: string) {
      const want = new Set(range.split(",").map(Number));
      for (const m of this.msgs().filter((x) => want.has(x.uid))) {
        yield {
          uid: m.uid,
          envelope: { messageId: `<${m.uid}@${this.user}>`, from: [{ address: m.from, name: "Client" }], to: m.to.map((address) => ({ address })), cc: [], subject: m.subject, date: new Date("2026-12-01T10:00:00Z") },
          bodyStructure: { type: "text/plain" },
        };
      }
    }
    async fetchOne(uid: string) {
      const m = this.msgs().find((x) => x.uid === Number(uid))!;
      return { source: Buffer.from(`Subject: ${m.subject}\r\nContent-Type: text/plain\r\n\r\n${m.text}`) };
    }
    async logout() {}
    close() {}
  }
  return { ImapFlow };
});

import { syncInbox } from "./inbox";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const log: { table: string; op: string; payload?: unknown }[] = [];
  const from = (table: string) => {
    let op = "select";
    let payload: unknown;
    const filters: [string, unknown][] = [];
    const b: Record<string, unknown> = {};
    const chain = () => b;
    Object.assign(b, {
      select: chain,
      order: chain,
      limit: chain,
      range: chain,
      not: chain,
      neq: chain,
      in: chain,
      eq: (k: string, v: unknown) => (filters.push([k, v]), b),
      update: (p: unknown) => ((op = "update"), (payload = p), b),
      upsert: (p: unknown) => ((op = "upsert"), (payload = p), b),
      delete: () => ((op = "delete"), b),
      maybeSingle: () => {
        const rows = (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      then: (res: (v: unknown) => void) => {
        log.push({ table, op, payload });
        if (op === "upsert" && table === "email_sync_state") {
          const r = payload as Row;
          tables[table] = [...(tables[table] ?? []).filter((x) => !(x.mailbox === r.mailbox && x.folder === r.folder)), r];
        }
        if (op === "upsert" && table === "contact_emails") tables[table] = [...(tables[table] ?? []), ...(payload as Row[])];
        res({ data: op === "select" ? (tables[table] ?? []) : null, error: null });
      },
    });
    return b;
  };
  return { db: { from } as never, log, tables };
}

const ACC = "acc1";
const base = () => ({
  email_sync_state: [] as Row[],
  contact_emails: [] as Row[],
  contacts: [{ id: "c1", email: "client@x.com" }, { id: "c2", email: "tm@gmail.com" }],
  email_mailboxes: [
    { id: "m1", account_id: ACC, user_id: "u1", email_address: "tm@gmail.com", imap_host: "imap.gmail.com", imap_port: 993, secret_enc: "enc:pw1", last_sync_at: null },
    { id: "m2", account_id: ACC, user_id: "gone", email_address: "left@gmail.com", imap_host: "imap.gmail.com", imap_port: 993, secret_enc: "enc:pw2", last_sync_at: null },
  ],
  profiles: [{ user_id: "u1", account_id: ACC }, { user_id: "gone", account_id: "other" }],
});
const decrypt = (s: string) => s.replace(/^enc:/, "");

beforeEach(() => {
  server.logins = [];
  server.locks = [];
  server.failLogin.clear();
  server.folders = {
    "tm@gmail.com|INBOX": [
      { uid: 1, from: "client@x.com", to: ["tm@gmail.com"], subject: "TEST – GST docs", text: "Please find attached." },
      { uid: 2, from: "youtube@google.com", to: ["tm@gmail.com"], subject: "Personal", text: "secret personal text" },
    ],
    "tm@gmail.com|[Gmail]/Sent Mail": [{ uid: 5, from: "tm@gmail.com", to: ["client@x.com"], subject: "TEST – Re: GST docs", text: "Received, thanks." }],
  };
});

describe("syncInbox (fake server)", () => {
  it("keeps only client mail, read-only, from members' mailboxes", async () => {
    const { db, tables } = fakeDb(base());
    const r = await syncInbox(db, decrypt, {});
    expect(r.ok).toBe(true);
    expect(server.logins).toEqual(["tm@gmail.com"]); // the ex-member's mailbox is skipped
    expect(server.locks.every((l) => l.readOnly)).toBe(true);
    expect(server.locks.map((l) => l.path)).toEqual(["INBOX", "[Gmail]/Sent Mail"]); // never Trash
    const saved = tables.contact_emails;
    expect(saved.map((e) => [e.contact_id, e.direction, e.subject])).toEqual([
      ["c1", "in", "TEST – GST docs"],
      ["c1", "out", "TEST – Re: GST docs"],
    ]);
    expect(saved[0]).toMatchObject({ mailbox_id: "m1", via_user_id: "u1", body_text: "Please find attached." });
    expect(JSON.stringify(saved)).not.toContain("secret personal text"); // personal mail never stored
    expect(tables.email_sync_state.map((s) => [s.folder, s.last_uid])).toEqual([
      ["INBOX", 2],
      ["[Gmail]/Sent Mail", 5],
    ]);
  });

  it("second run only looks at new mail", async () => {
    const t = base();
    const { db } = fakeDb(t);
    await syncInbox(db, decrypt, {});
    server.folders["tm@gmail.com|INBOX"].push({ uid: 3, from: "client@x.com", to: ["tm@gmail.com"], subject: "TEST – new", text: "New one" });
    await syncInbox(db, decrypt, {});
    expect(t.contact_emails.map((e) => e.subject)).toEqual(["TEST – GST docs", "TEST – Re: GST docs", "TEST – new"]);
  });

  it("a wrong password stops that mailbox and says why", async () => {
    server.failLogin.add("tm@gmail.com");
    const { db, log } = fakeDb(base());
    const r = await syncInbox(db, decrypt, {});
    expect(r.mailboxes[0]).toMatchObject({ ok: false });
    const upd = log.find((l) => l.table === "email_mailboxes" && l.op === "update")?.payload as Row;
    expect(upd).toMatchObject({ status: "error" });
    expect(String(upd.last_error)).toMatch(/App Password/);
    expect(JSON.stringify(log)).not.toContain("pw1"); // the password is never written anywhere
  });
});
