-- Undo 112: removes call history (the calls themselves were never stored).
-- The "📞 Voice call · 4:12" lines already posted in chats stay; they are
-- ordinary messages.
BEGIN;
DROP TABLE IF EXISTS team_call_participants;
DROP TABLE IF EXISTS team_calls;
COMMIT;
NOTIFY pgrst, 'reload schema';
