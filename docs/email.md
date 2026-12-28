# Email (Hostinger mailbox)

## Sending (quotations, invoices)

`src/lib/email/mailer.ts` sends over SMTP. Settings (hPanel → the CRM's environment variables):

| Name | Hostinger value |
|---|---|
| `SMTP_HOST` | `smtp.hostinger.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | the mailbox address, e.g. `accounts@deccanfilings.com` |
| `SMTP_PASS` | that mailbox's password |
| `SMTP_FROM_NAME` | `Deccan Filings` (optional) |

Every email the CRM sends is also logged on the Emails tab of each contact it went to (`recordSentEmail`).

## Write email (28 Dec 2026)

Anyone but a viewer can write an ordinary email from the CRM:

- **A client's page:** click their email address under the name, or **Write email** on the Emails tab (To is filled in).
- **Reply:** open a received email (client's Emails tab, or the Emails page) and press **Reply**: To, "Re: subject" and
  the quoted email are filled in.
- **Emails page:** **Write email** at the top (To empty).

To and CC (up to 5 each, separated by commas), Subject, Message (the signature "Regards, <your name>, Deccan Filings"
is filled in and can be changed), and up to 5 files, 8 MB in all (program files such as .exe are refused). It goes
out from the firm mailbox (`SMTP_USER`, sender name `SMTP_FROM_NAME` or "Deccan Filings"); replies come back to that
mailbox. The email is logged on the Emails tab of every client it went to and of the client it was written from;
the files themselves aren't kept, only their names and sizes. `POST /api/email/send` (multipart), 20 emails per
person per 10 minutes. No migration.

## Client emails on contacts (migration 097)

**Mailboxes.** Each person connects their own mailbox in **Settings → My email** (several are fine):

- **Hostinger** (Team Leaders): the address and the mailbox password. Server `imap.hostinger.com`
  (`EMAIL_DEFAULT_IMAP_HOST` to change).
- **Gmail** (Team Members' dedicated work Gmails): the address and a **Google App Password** (Google Account → Security →
  2-Step Verification → App passwords). The normal Gmail password is refused. Server `imap.gmail.com`.
- The CRM logs in once to check it, then stores it encrypted with `ENCRYPTION_KEY` (`email_mailboxes.secret_enc`).
  Signed-in users can't read that column, owners included. It's never returned or logged.
- People see their own mailboxes; owners and Team Leaders see who connected what (not passwords). A person disconnects
  their own; owners can disconnect anyone's. Disconnecting deletes the password and keeps the client emails already saved.
- The firm mailbox from the SMTP/IMAP settings is read too, if set (optional).
- A rejected login marks the mailbox **Stopped** (shown in My email) until it's connected again, so a changed password
  doesn't keep failing and lock the account. Mailboxes of people no longer in the account are skipped.

**Sync.** `/api/cron/email-sync` (every 5 minutes) reads each mailbox (`src/lib/email/inbox.ts`), least recently
checked first, for up to about 100 seconds per run:

- **Inbox:** keeps messages **from** a contact's email address. **Sent:** keeps messages **to/cc** a contact.
  Everything else (personal mail, newsletters…) is only looked at for its addresses, never downloaded or stored.
  The team's own addresses never count as a client.
- Stores sender, recipients, subject, date, the **plain text** (max 60,000 characters), attachment **names and sizes**,
  and whose mailbox it came from. No HTML and no attachment files: those stay in the mailbox.
- Opens folders read-only: nothing is marked as read, moved or deleted. Trash, Spam, Drafts and All Mail are never read.
- First run of a mailbox: the last 30 days. After that, only new mail (`email_sync_state`, last UID per folder).
  Up to 60 matched messages per folder per run; the rest follow on the next runs.
- The same email in two mailboxes (e.g. a TL cc'd) is stored once per contact.
- Mail is matched when it arrives. Adding an email address to a contact later doesn't pull in older mail.
- **Everyone in the account can read the Emails tab** (sv's decision, 9 Dec 2026). Only the server writes.

**Before staff connect:** add this to the monitoring policy they signed (only client emails are kept; personal mail is
skipped) and have them sign it again.

Optional settings: `IMAP_HOST`, `IMAP_PORT` (993), `IMAP_USER` / `IMAP_PASS` (default: the SMTP ones) for the firm
mailbox, `EMAIL_ACCOUNT_ID` (default `BRIDGE_ACCOUNT_ID`), `EMAIL_SYNC=off` to stop everything.

**Scheduling:** add an hPanel cron job every 5 minutes calling `https://crm.deccanfilings.com/api/cron/email-sync` with
`Authorization: Bearer <CRON_SECRET>`, like the other jobs (or add `email-sync` to `CRON_JOBS` for the in-app scheduler).
