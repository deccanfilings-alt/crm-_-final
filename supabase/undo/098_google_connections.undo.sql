-- UNDO 098: removes the Google connections and the CRM's Google key
-- (files already in people's Drives stay there).
DROP TABLE IF EXISTS public.google_app_settings;
DROP TABLE IF EXISTS public.google_connections;
NOTIFY pgrst, 'reload schema';
