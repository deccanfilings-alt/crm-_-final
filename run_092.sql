-- RUN 092 (Handled by / Source / Referred by on clients). Not an undo file.

-- 092: who handles each client, and where the client came from.
--
-- contacts.handled_by: the staff member who looks after the client. New
--   work for the client (website jobs, recurring tasks, jobs/tasks made
--   without an assignee) goes to them. Empty = new client: the front
--   office's "To assign" list. The first person a client's work is
--   assigned to becomes the one who handles them.
-- contacts.source: ads / referral / website / existing / walk_in / other.
-- contacts.referred_by: free text, for referrals.
--
-- Additive only: three nullable columns, a check, an index. No data changes.
-- Undo: supabase/undo/092_contacts_handled_by.undo.sql

BEGIN;

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS handled_by UUID REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source TEXT,
  ADD COLUMN IF NOT EXISTS referred_by TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contacts_source_check') THEN
    ALTER TABLE public.contacts ADD CONSTRAINT contacts_source_check
      CHECK (source IS NULL OR source IN ('ads', 'referral', 'website', 'existing', 'walk_in', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contacts_referred_by_len') THEN
    ALTER TABLE public.contacts ADD CONSTRAINT contacts_referred_by_len
      CHECK (referred_by IS NULL OR length(referred_by) <= 200);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_contacts_account_handled_by ON public.contacts (account_id, handled_by);

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify: new_columns 3, source_check 1, and clients_unchanged = how many clients you have.
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_name = 'contacts' AND column_name IN ('handled_by', 'source', 'referred_by')) AS new_columns,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'contacts_source_check') AS source_check,
  (SELECT count(*) FROM contacts) AS clients_unchanged,
  (SELECT count(*) FROM contacts WHERE handled_by IS NOT NULL) AS handled_now;
