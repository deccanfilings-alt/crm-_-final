import { describe, expect, it, vi } from "vitest";

import { buildContactIndex, matchContacts, normalizeEmail, recordSentEmail, snippetOf, toStoredBody, BODY_MAX } from "./contact-emails";

describe("normalizeEmail", () => {
  it("lower-cases, trims and strips angle brackets", () => {
    expect(normalizeEmail("  <Client@Example.COM> ")).toBe("client@example.com");
    expect(normalizeEmail("not an email")).toBeNull();
    expect(normalizeEmail(undefined)).toBeNull();
  });
});

describe("contact matching", () => {
  const index = buildContactIndex(
    [
      { id: "c1", email: "A@x.com" },
      { id: "c2", email: "b@y.com, a@x.com" },
      { id: "c3", email: "office@deccanfilings.com" },
      { id: "c4", email: null },
    ],
    ["Office@DeccanFilings.com"],
  );
  it("matches every contact with the address, once each", () => {
    expect(matchContacts(index, ["a@x.com", "A@X.com"])).toEqual(["c1", "c2"]);
    expect(matchContacts(index, ["b@y.com"])).toEqual(["c2"]);
  });
  it("never matches the firm's own mailbox or unknown addresses", () => {
    expect(matchContacts(index, ["office@deccanfilings.com", "stranger@z.com", null])).toEqual([]);
  });
});

describe("stored text", () => {
  it("caps the body and tidies blank lines", () => {
    expect(toStoredBody("a\r\n\r\n\r\n\r\n\r\nb  \n")).toBe("a\n\n\nb");
    expect(toStoredBody("x".repeat(BODY_MAX + 10))!.length).toBeLessThanOrEqual(BODY_MAX);
    expect(toStoredBody("   ")).toBeNull();
  });
  it("snippet skips quoted reply lines", () => {
    expect(snippetOf("Thanks, received.\n> On Monday you wrote:\n> old text")).toBe("Thanks, received.");
  });
});

describe("recordSentEmail", () => {
  function fakeAdmin(contacts: { id: string; email: string }[], upsertError: unknown = null) {
    const upsert = vi.fn().mockResolvedValue({ error: upsertError });
    const select = {
      eq: () => select,
      not: () => select,
      neq: () => select,
      range: () => Promise.resolve({ data: contacts, error: null }),
    };
    const admin = { from: (t: string) => (t === "contacts" ? { select: () => select } : { upsert }) };
    return { admin: admin as never, upsert };
  }
  const mail = {
    accountId: "acc",
    userId: "u1",
    from: "office@deccanfilings.com",
    to: ["client@x.com"],
    cc: ["nobody@z.com"],
    subject: "TEST – Quotation Q-1",
    text: "Please find the quotation.",
    messageId: "<m1@deccanfilings.com>",
  };
  it("logs one row per matched contact, as sent from the CRM", async () => {
    const { admin, upsert } = fakeAdmin([{ id: "c1", email: "client@x.com" }]);
    expect(await recordSentEmail(() => admin, mail)).toBe(1);
    const rows = upsert.mock.calls[0][0];
    expect(rows[0]).toMatchObject({ contact_id: "c1", direction: "out", source: "crm", message_key: "<m1@deccanfilings.com>" });
  });
  it("does nothing when no recipient is a contact", async () => {
    const { admin, upsert } = fakeAdmin([]);
    expect(await recordSentEmail(() => admin, mail)).toBe(0);
    expect(upsert).not.toHaveBeenCalled();
  });
  it("never throws (the email is already sent)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      recordSentEmail(() => {
        throw new Error("no service key");
      }, mail),
    ).resolves.toBe(0);
    warn.mockRestore();
  });
});
