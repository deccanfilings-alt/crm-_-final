-- UNDO for 104_push_subscriptions.sql. Removes the saved browsers; alerts
-- then only show while a CRM tab is open (as before 104).
DROP TABLE IF EXISTS public.push_subscriptions;
NOTIFY pgrst, 'reload schema';
