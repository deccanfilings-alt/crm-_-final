-- UNDO 097: removes client emails from the CRM (deletes the stored emails
-- and the connected mailboxes with their encrypted passwords).
DROP TABLE IF EXISTS public.email_sync_state;
DROP TABLE IF EXISTS public.contact_emails;
DROP TABLE IF EXISTS public.email_mailboxes;
NOTIFY pgrst, 'reload schema';
