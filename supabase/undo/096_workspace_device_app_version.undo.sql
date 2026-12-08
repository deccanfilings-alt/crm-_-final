-- UNDO 096: forget the reported app versions.
REVOKE SELECT (app_version) ON public.workspace_devices FROM authenticated;
ALTER TABLE public.workspace_devices DROP CONSTRAINT IF EXISTS workspace_devices_app_version_format;
ALTER TABLE public.workspace_devices DROP COLUMN IF EXISTS app_version;
NOTIFY pgrst, 'reload schema';
