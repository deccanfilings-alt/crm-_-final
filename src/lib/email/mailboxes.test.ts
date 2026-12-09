import { describe, expect, it } from "vitest";

import { describeImapError, imapServerFor } from "./inbox";
import { parseMailboxInput } from "./mailboxes";

describe("parseMailboxInput", () => {
  it("Gmail: needs a 16-letter App Password, spaces removed", () => {
    const ok = parseMailboxInput({ email: " Ravi.DF@Gmail.com ", password: "abcd efgh ijkl mnop" });
    expect(ok).toEqual({
      ok: true,
      value: { address: "ravi.df@gmail.com", password: "abcdefghijklmnop", provider: "gmail", host: "imap.gmail.com", port: 993 },
    });
    const normal = parseMailboxInput({ email: "ravi@gmail.com", password: "MyNormalPass123" });
    expect(normal.ok).toBe(false);
    expect(!normal.ok && normal.error).toMatch(/App Password/);
  });
  it("Other domains use Hostinger, password kept as typed", () => {
    expect(parseMailboxInput({ email: "tl@deccanfilings.com", password: " p a ss " })).toMatchObject({
      ok: true,
      value: { provider: "hostinger", host: "imap.hostinger.com", password: " p a ss " },
    });
  });
  it("rejects a bad address or empty password", () => {
    expect(parseMailboxInput({ email: "nope", password: "x" }).ok).toBe(false);
    expect(parseMailboxInput({ email: "a@b.com", password: "  " }).ok).toBe(false);
    expect(parseMailboxInput(null).ok).toBe(false);
  });
});

describe("imapServerFor / describeImapError", () => {
  it("picks the server by domain", () => {
    expect(imapServerFor("x@googlemail.com").host).toBe("imap.gmail.com");
    expect(imapServerFor("x@deccanfilings.com", { EMAIL_DEFAULT_IMAP_HOST: "imap.other.com" }).host).toBe("imap.other.com");
  });
  it("explains a rejected Gmail login without echoing details", () => {
    const e = Object.assign(new Error("Command failed"), { authenticationFailed: true });
    const d = describeImapError(e, "gmail");
    expect(d.auth).toBe(true);
    expect(d.message).toMatch(/App Password/);
    expect(describeImapError(new Error("connect ETIMEDOUT"), "hostinger")).toMatchObject({ auth: false });
  });
});
