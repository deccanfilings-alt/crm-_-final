-- Undo 111. Read first:
--   * Thread replies are NOT deleted: they lose their thread link and show up
--     in the main chat again (in time order).
--   * Pending "remind me" reminders are deleted (they would never be sent).
--   * Tasks stay; only their link to the message is dropped.
--   * The unread-count function goes back to migration 059's version.

BEGIN;

CREATE OR REPLACE FUNCTION public.team_chat_unread_counts()
RETURNS TABLE (room_id UUID, unread BIGINT, last_read_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH visible AS (
    SELECT r.id FROM team_rooms r
    WHERE is_account_member(r.account_id) AND public.can_view_team_room(r.id)
  ),
  reads AS (
    SELECT v.id AS room_id,
           COALESCE(rr.last_read_at, NOW() - INTERVAL '7 days') AS last_read_at
    FROM visible v
    LEFT JOIN team_room_reads rr ON rr.room_id = v.id AND rr.user_id = auth.uid()
  )
  SELECT rd.room_id, COUNT(m.id) AS unread, rd.last_read_at
  FROM reads rd
  LEFT JOIN team_messages m
    ON m.room_id = rd.room_id
   AND m.created_at > rd.last_read_at
   AND m.sender_id <> auth.uid()
  GROUP BY rd.room_id, rd.last_read_at;
$$;
GRANT EXECUTE ON FUNCTION public.team_chat_unread_counts() TO authenticated;

DROP TABLE IF EXISTS team_message_reminders;
DROP INDEX IF EXISTS action_items_team_message;
ALTER TABLE action_items DROP COLUMN IF EXISTS team_message_id;
DROP INDEX IF EXISTS team_messages_thread;
ALTER TABLE team_messages
  DROP COLUMN IF EXISTS thread_id,
  DROP COLUMN IF EXISTS reply_count,
  DROP COLUMN IF EXISTS last_reply_at;

COMMIT;

NOTIFY pgrst, 'reload schema';
