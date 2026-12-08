-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 096. Not an undo file.

-- 096: which Workspace app version each paired PC runs (docs/workspace.md).
-- The app (0.1.10 and later) sends it with its requests; the CRM keeps the
-- latest one on the device, so the owner can see who still needs to update.
--
-- Additive: one nullable column, readable like the other device columns.
-- NULL = not reported yet (0.1.9 or older, or the Chrome extension).
-- Undo: supabase/undo/096_workspace_device_app_version.undo.sql

ALTER TABLE public.workspace_devices
  ADD COLUMN IF NOT EXISTS app_version TEXT;

ALTER TABLE public.workspace_devices DROP CONSTRAINT IF EXISTS workspace_devices_app_version_format;
ALTER TABLE public.workspace_devices
  ADD CONSTRAINT workspace_devices_app_version_format
  CHECK (app_version IS NULL OR app_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$');

GRANT SELECT (app_version) ON public.workspace_devices TO authenticated;

COMMENT ON COLUMN public.workspace_devices.app_version IS
  'Workspace app version last reported by this PC (e.g. 0.1.10). NULL = not reported (0.1.9 or older, or Chrome extension).';

NOTIFY pgrst, 'reload schema';

-- Verification: expect new_column 1, format_rule 1, devices_with_version 0.
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND table_name = 'workspace_devices' AND column_name = 'app_version') AS new_column,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'workspace_devices_app_version_format') AS format_rule,
  (SELECT count(*) FROM public.workspace_devices WHERE app_version IS NOT NULL) AS devices_with_version;
