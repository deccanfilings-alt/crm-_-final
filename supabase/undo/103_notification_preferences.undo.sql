-- UNDO 103: everyone goes back to all alerts on. Alerts already sent stay.
DROP INDEX IF EXISTS public.idx_notifications_unread_conversation;
DROP TABLE IF EXISTS public.notification_preferences;
NOTIFY pgrst, 'reload schema';
