-- UNDO 092: removes handled_by / source / referred_by from contacts.
-- This deletes what was typed into those three fields. Back up first.

BEGIN;
DROP INDEX IF EXISTS public.idx_contacts_account_handled_by;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_referred_by_len;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_source_check;
ALTER TABLE public.contacts
  DROP COLUMN IF EXISTS referred_by,
  DROP COLUMN IF EXISTS source,
  DROP COLUMN IF EXISTS handled_by;
COMMIT;

NOTIFY pgrst, 'reload schema';
