-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 097 (client emails + connected mailboxes). Not an undo file.

-- 097: client emails in the CRM (docs/email.md).
-- A cron job (/api/cron/email-sync) reads the firm's Hostinger mailbox over
-- IMAP and keeps only messages to or from a contact's email address, one row
-- per matched contact. Emails sent from the CRM (quotations, invoices) are
-- logged here too. Plain text only: no HTML, no attachment files (names only).
--
-- Mailboxes: the firm mailbox from the environment, plus mailboxes staff
-- connect themselves (Settings → My email): Hostinger or Gmail, with the
-- password / Google App Password stored encrypted (ENCRYPTION_KEY), never
-- readable by signed-in users.
--
-- Additive: three new tables. Members of the account can read client
-- emails; only the server (service role) writes.
-- Undo: supabase/undo/097_contact_emails.undo.sql

CREATE TABLE IF NOT EXISTS public.email_mailboxes (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email_address  TEXT NOT NULL CHECK (email_address = lower(email_address) AND email_address ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  provider       TEXT NOT NULL CHECK (provider IN ('gmail', 'hostinger', 'other')),
  imap_host      TEXT NOT NULL,
  imap_port      INTEGER NOT NULL DEFAULT 993 CHECK (imap_port BETWEEN 1 AND 65535),
  secret_enc     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error')),
  last_error     TEXT,
  last_sync_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT email_mailboxes_unique UNIQUE (account_id, email_address)
);
CREATE INDEX IF NOT EXISTS idx_email_mailboxes_user ON public.email_mailboxes (user_id);

ALTER TABLE public.email_mailboxes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_mailboxes_select ON public.email_mailboxes;
-- Your own mailboxes; owners and Team Leaders see who has connected what.
CREATE POLICY email_mailboxes_select ON public.email_mailboxes
  FOR SELECT USING (user_id = auth.uid() OR is_account_member(account_id, 'admin'));
REVOKE ALL ON public.email_mailboxes FROM anon, authenticated;
GRANT SELECT (id, account_id, user_id, email_address, provider, status, last_error, last_sync_at, created_at)
  ON public.email_mailboxes TO authenticated;

COMMENT ON TABLE public.email_mailboxes IS
  'Mailboxes read by the email sync. secret_enc is the encrypted password / App Password: server only.';

CREATE TABLE IF NOT EXISTS public.contact_emails (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id    UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  direction     TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  source        TEXT NOT NULL DEFAULT 'imap' CHECK (source IN ('imap', 'crm')),
  -- Message-ID header, or mailbox/folder/uid when a message has none.
  message_key   TEXT NOT NULL CHECK (char_length(message_key) BETWEEN 1 AND 500),
  mailbox       TEXT,
  -- Which connected mailbox it came from, and whose it is ("via Ravi's Gmail").
  mailbox_id    UUID REFERENCES public.email_mailboxes(id) ON DELETE SET NULL,
  via_user_id   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  from_address  TEXT,
  from_name     TEXT,
  to_addresses  TEXT[] NOT NULL DEFAULT '{}',
  cc_addresses  TEXT[] NOT NULL DEFAULT '{}',
  subject       TEXT,
  snippet       TEXT,
  body_text     TEXT CHECK (body_text IS NULL OR char_length(body_text) <= 60000),
  attachments   JSONB NOT NULL DEFAULT '[]'::jsonb,
  sent_at       TIMESTAMPTZ NOT NULL,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contact_emails_unique UNIQUE (account_id, contact_id, message_key)
);

CREATE INDEX IF NOT EXISTS idx_contact_emails_contact ON public.contact_emails (contact_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_emails_account ON public.contact_emails (account_id, sent_at DESC);

ALTER TABLE public.contact_emails ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contact_emails_select ON public.contact_emails;
CREATE POLICY contact_emails_select ON public.contact_emails
  FOR SELECT USING (is_account_member(account_id));
REVOKE ALL ON public.contact_emails FROM anon;
GRANT SELECT ON public.contact_emails TO authenticated;

COMMENT ON TABLE public.contact_emails IS
  'Client emails matched to contacts (IMAP sync of the firm mailbox, plus emails sent from the CRM). Written by the server only.';

-- Where the sync got to, per mailbox folder. Server only (no policies).
CREATE TABLE IF NOT EXISTS public.email_sync_state (
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  mailbox       TEXT NOT NULL,
  folder        TEXT NOT NULL,
  uid_validity  TEXT NOT NULL,
  last_uid      BIGINT NOT NULL DEFAULT 0,
  last_run_at   TIMESTAMPTZ,
  last_error    TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, mailbox, folder)
);
ALTER TABLE public.email_sync_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_sync_state FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Verification: expect mailboxes_table 1, contact_emails_table 1, sync_state_table 1, policies 2, password_hidden true, emails 0
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='email_mailboxes') AS mailboxes_table,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='contact_emails') AS contact_emails_table,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='email_sync_state') AS sync_state_table,
  (SELECT count(*) FROM pg_policies WHERE tablename IN ('email_mailboxes','contact_emails')) AS policies,
  NOT has_column_privilege('authenticated', 'public.email_mailboxes', 'secret_enc', 'SELECT') AS password_hidden,
  (SELECT count(*) FROM public.contact_emails) AS emails;
