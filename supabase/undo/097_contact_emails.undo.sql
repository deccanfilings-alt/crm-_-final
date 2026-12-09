-- UNDO 097: removes client emails from the CRM (deletes the stored emails).
DROP TABLE IF EXISTS public.email_sync_state;
DROP TABLE IF EXISTS public.contact_emails;
NOTIFY pgrst, 'reload schema';
