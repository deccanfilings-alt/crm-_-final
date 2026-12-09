-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 097 (client emails). Not an undo file.

-- 097: client emails in the CRM (docs/email.md).
-- A cron job (/api/cron/email-sync) reads the firm's Hostinger mailbox over
-- IMAP and keeps only messages to or from a contact's email address, one row
-- per matched contact. Emails sent from the CRM (quotations, invoices) are
-- logged here too. Plain text only: no HTML, no attachment files (names only).
--
-- Additive: two new tables. Members of the account can read; only the
-- server (service role) writes.
-- Undo: supabase/undo/097_contact_emails.undo.sql

CREATE TABLE IF NOT EXISTS public.contact_emails (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id    UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  direction     TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  source        TEXT NOT NULL DEFAULT 'imap' CHECK (source IN ('imap', 'crm')),
  -- Message-ID header, or mailbox/folder/uid when a message has none.
  message_key   TEXT NOT NULL CHECK (char_length(message_key) BETWEEN 1 AND 500),
  mailbox       TEXT,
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

-- Verification: expect contact_emails_table 1, sync_state_table 1, read_policy 1, emails 0
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='contact_emails') AS contact_emails_table,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='email_sync_state') AS sync_state_table,
  (SELECT count(*) FROM pg_policies WHERE tablename='contact_emails' AND policyname='contact_emails_select') AS read_policy,
  (SELECT count(*) FROM public.contact_emails) AS emails;
