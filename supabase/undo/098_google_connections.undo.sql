-- UNDO 098: removes the Google connections (files already in people's Drives stay there).
DROP TABLE IF EXISTS public.google_connections;
NOTIFY pgrst, 'reload schema';
