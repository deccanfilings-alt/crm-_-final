import { describe, expect, it } from "vitest";

import { buildContactIndex } from "./contact-emails";
import { attachmentsOf, contactsFor, inboxConfig } from "./inbox";

describe("inboxConfig", () => {
  it("reuses the Hostinger SMTP settings", () => {
    const c = inboxConfig({ SMTP_HOST: "smtp.hostinger.com", SMTP_USER: "office@x.com", SMTP_PASS: "p", BRIDGE_ACCOUNT_ID: "acc" });
    expect(c).toMatchObject({ configured: true, host: "imap.hostinger.com", port: 993, user: "office@x.com", accountId: "acc" });
  });
  it("is off without a host, login or account, or with EMAIL_SYNC=off", () => {
    expect(inboxConfig({ SMTP_USER: "a@x.com", SMTP_PASS: "p", BRIDGE_ACCOUNT_ID: "acc" }).configured).toBe(false); // gmail default: no IMAP host
    expect(inboxConfig({ IMAP_HOST: "imap.h.com", IMAP_USER: "a@x.com", IMAP_PASS: "p" }).missing).toEqual([
      "EMAIL_ACCOUNT_ID (or BRIDGE_ACCOUNT_ID)",
    ]);
    expect(
      inboxConfig({ IMAP_HOST: "imap.h.com", IMAP_USER: "a@x.com", IMAP_PASS: "p", EMAIL_ACCOUNT_ID: "acc", EMAIL_SYNC: "off" }).configured,
    ).toBe(false);
  });
});

describe("attachmentsOf", () => {
  it("lists attachment names, not the text parts", () => {
    const tree = {
      type: "multipart/mixed",
      childNodes: [
        { type: "text/plain", part: "1" },
        { type: "application/pdf", part: "2", disposition: "attachment", dispositionParameters: { filename: "GST-return.pdf" }, size: 2048 },
        { type: "image/png", part: "3", parameters: { name: "sign.png" }, size: 100 },
      ],
    };
    expect(attachmentsOf(tree as never).map((a) => a.name)).toEqual(["GST-return.pdf", "sign.png"]);
  });
});

describe("contactsFor", () => {
  const index = buildContactIndex([{ id: "c1", email: "client@x.com" }]);
  const msg = (from: string, to: string[]) =>
    ({ uid: 1, envelope: { from: [{ address: from }], to: to.map((address) => ({ address })), cc: [] } }) as never;
  it("Inbox: matches the sender only", () => {
    expect(contactsFor(index, msg("client@x.com", ["office@x.com"]), "in")).toEqual(["c1"]);
    expect(contactsFor(index, msg("office@x.com", ["client@x.com"]), "in")).toEqual([]);
  });
  it("Sent: matches the recipients", () => {
    expect(contactsFor(index, msg("office@x.com", ["client@x.com"]), "out")).toEqual(["c1"]);
  });
});

describe("syncInbox guards", async () => {
  const { syncInbox } = await import("./inbox");
  const probe = (error: unknown) =>
    ({ from: () => ({ select: () => ({ limit: () => Promise.resolve({ data: [], error }), eq: () => ({}) }) }) }) as never;
  it("skips quietly before migration 097", async () => {
    expect(await syncInbox(probe({ code: "42P01" }), (s) => s, {})).toMatchObject({ ok: true, skipped: "migration 097 not applied" });
  });
  it("can be switched off", async () => {
    expect(await syncInbox(probe(null), (s) => s, { EMAIL_SYNC: "off" })).toMatchObject({ skipped: "EMAIL_SYNC=off" });
  });
});
