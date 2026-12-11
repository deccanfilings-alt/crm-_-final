-- UNDO for 105_wam_app_break.sql. The app's break then stays a private
-- break only (the CRM clock is not changed by it), as before 105.
DROP FUNCTION IF EXISTS wam_app_break(UUID, TEXT);
NOTIFY pgrst, 'reload schema';
