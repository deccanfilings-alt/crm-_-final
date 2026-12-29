-- Undo 110: removes pins, the "Forwarded" label and everyone's mute/archive
-- settings. Messages themselves are not touched (forwarded copies stay, just
-- without the label). Run the code first if it still expects these (it
-- doesn't: it works without them).

BEGIN;

DROP TABLE IF EXISTS team_room_prefs;
DROP INDEX IF EXISTS team_messages_pinned;
ALTER TABLE team_messages
  DROP COLUMN IF EXISTS pinned_at,
  DROP COLUMN IF EXISTS pinned_by,
  DROP COLUMN IF EXISTS forwarded;

COMMIT;

NOTIFY pgrst, 'reload schema';
