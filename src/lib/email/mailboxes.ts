// Validation for Settings → My email (docs/email.md). Pure: tested.
import { normalizeEmail } from "./contact-emails";
import { imapServerFor } from "./inbox";

type Env = Record<string, string | undefined>;

export interface MailboxInput {
  address: string;
  password: string;
  provider: "gmail" | "hostinger";
  host: string;
  port: number;
}

/** Body of POST /api/email/mailboxes -> what to test and save, or the error to show. */
export function parseMailboxInput(body: unknown, env: Env = process.env): { ok: true; value: MailboxInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const address = normalizeEmail(b.email);
  if (!address) return { ok: false, error: "Enter a valid email address" };
  if (typeof b.password !== "string" || !b.password.trim()) return { ok: false, error: "Enter the password" };
  const server = imapServerFor(address, env);
  // Google shows App Passwords in groups of four ("abcd efgh ijkl mnop").
  const password = server.provider === "gmail" ? b.password.replace(/\s+/g, "") : b.password;
  if (password.length > 200) return { ok: false, error: "That password is too long" };
  if (server.provider === "gmail" && !/^[a-z]{16}$/i.test(password)) {
    return {
      ok: false,
      error:
        "For Gmail, use a 16-letter Google App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password.",
    };
  }
  return { ok: true, value: { address, password, provider: server.provider, host: server.host, port: server.port } };
}
