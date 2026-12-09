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

## Client emails on contacts (migration 097)

`/api/cron/email-sync` (every 5 minutes) reads the same mailbox over IMAP (`src/lib/email/inbox.ts`):

- **Inbox:** keeps messages **from** a contact's email address. **Sent:** keeps messages **to/cc** a contact.
  Everything else is skipped and never stored. The firm's own address is never matched.
- Stores sender, recipients, subject, date, the **plain text** (max 60,000 characters), and attachment **names and
  sizes**. No HTML and no attachment files: those stay in the mailbox.
- Opens folders read-only: nothing is marked as read, moved or deleted.
- First run: the last 30 days. After that, only new mail (`email_sync_state` keeps the last UID per folder).
  Up to 60 matched messages per folder per run; the rest follow on the next runs.
- Mail is matched when it arrives. Adding an email address to a contact later doesn't pull in older mail.
- Everyone in the account can read the Emails tab (same as contacts). Only the server writes.

Optional settings: `IMAP_HOST` (default: `SMTP_HOST` with `smtp.` → `imap.`), `IMAP_PORT` (993), `IMAP_USER` /
`IMAP_PASS` (default: the SMTP ones), `EMAIL_ACCOUNT_ID` (default `BRIDGE_ACCOUNT_ID`), `EMAIL_SYNC=off` to stop.

**Scheduling:** add an hPanel cron job every 5 minutes calling `https://crm.deccanfilings.com/api/cron/email-sync` with
`Authorization: Bearer <CRON_SECRET>`, like the other jobs (or add `email-sync` to `CRON_JOBS` for the in-app scheduler).

One mailbox for now. Several staff mailboxes would need passwords stored encrypted in the CRM and a settings page.
