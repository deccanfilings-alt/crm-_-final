-- UNDO for 093_contact_handler_log.sql. Removes the Handled by change log,
-- the bulk batches and their functions. contacts.handled_by values stay as
-- they are (undo individual batches in the CRM first if you want them back).
-- Deletes the log: export contact_handler_changes first if you need it.

DROP TRIGGER IF EXISTS trg_contacts_handler_log ON public.contacts;
DROP FUNCTION IF EXISTS public.log_contact_handler_change();
DROP FUNCTION IF EXISTS public.apply_contact_handler_batch(UUID, UUID, TEXT, TEXT, JSONB, JSONB);
DROP FUNCTION IF EXISTS public.undo_contact_handler_batch(UUID, UUID, UUID);
DROP TABLE IF EXISTS public.contact_handler_changes;
DROP TABLE IF EXISTS public.contact_handler_batches;

NOTIFY pgrst, 'reload schema';
