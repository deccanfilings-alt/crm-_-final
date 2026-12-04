-- Undo 087: removes the Workspace tables and ALL their data
-- (paired devices and logged activity). Take a backup first.
BEGIN;
DROP TABLE IF EXISTS public.workspace_activity;
DROP TABLE IF EXISTS public.workspace_devices;
DROP TABLE IF EXISTS public.workspace_pairing_codes;
COMMIT;
NOTIFY pgrst, 'reload schema';
