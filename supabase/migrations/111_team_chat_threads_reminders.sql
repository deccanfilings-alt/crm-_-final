-- 111: Team Chat threads, "remind me", and tasks linked to messages
-- (docs/team-chat.md, "Threads, reminders, tasks, formatting").
--
--   team_messages.thread_id      a reply inside a thread (the first message's id);
--                                kept out of the main chat
--   team_messages.reply_count /  shown on the first message ("3 replies · 2:10 pm"),
--     last_reply_at              kept up to date by the app
--   action_items.team_message_id the message a task was made from (shows the
--                                task's status on that message)
--   team_message_reminders       "remind me about this message at …", one per
--                                person per message; sent by the task-reminders job
--
-- The unread counts in the chat list no longer count thread replies (people in
-- a thread get an alert for them instead).
--
-- Additive: columns, one table, two indexes; the unread-count function is
-- replaced by the same one plus "not a thread reply". Nothing removed. The
-- code already deployed works with and without this (threads and reminders
-- stay hidden until it runs; making a task works, just without the link).
-- Undo: supabase/undo/111_team_chat_threads_reminders.undo.sql

BEGIN;

ALTER TABLE team_messages
  ADD COLUMN IF NOT EXISTS thread_id UUID REFERENCES team_messages(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reply_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_reply_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS team_messages_thread
  ON team_messages (thread_id, created_at)
  WHERE thread_id IS NOT NULL;

ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS team_message_id UUID REFERENCES team_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS action_items_team_message
  ON action_items (team_message_id)
  WHERE team_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS team_message_reminders (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
  room_id    UUID NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
  remind_at  TIMESTAMPTZ NOT NULL,
  sent_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, message_id)
);

CREATE INDEX IF NOT EXISTS team_message_reminders_due
  ON team_message_reminders (remind_at)
  WHERE sent_at IS NULL;

-- Each person sees and changes only their own reminders, for chats they can see.
ALTER TABLE team_message_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_message_reminders_own ON team_message_reminders;
CREATE POLICY team_message_reminders_own ON team_message_reminders FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.can_view_team_room(room_id));

-- Same as migration 059, plus: thread replies don't count as unread in the list.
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
           -- a room never opened counts only the last 7 days as unread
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
   AND m.thread_id IS NULL
  GROUP BY rd.room_id, rd.last_read_at;
$$;
GRANT EXECUTE ON FUNCTION public.team_chat_unread_counts() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
