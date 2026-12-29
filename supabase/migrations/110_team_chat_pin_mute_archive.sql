-- 110: Team Chat pin, mute, archive, forward label (docs/team-chat.md, "Pin, mute, archive, forward").
--
--   team_messages.pinned_at / pinned_by   a message pinned in its chat (up to 3
--                                         per chat, enforced by the app)
--   team_messages.forwarded               shows "Forwarded" on a copy
--   team_room_prefs                       each person's own settings per chat:
--                                         muted_until (no alerts until then;
--                                         9999-12-31 = always), archived_at
--
-- Additive: three columns and one new table, nothing removed or rewritten.
-- Existing messages get pinned_at NULL and forwarded FALSE. The code already
-- deployed works with and without this (pin/mute/archive stay hidden until it
-- runs; forwarding works, just without the label).
-- Undo: supabase/undo/110_team_chat_pin_mute_archive.undo.sql

BEGIN;

ALTER TABLE team_messages
  ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pinned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS forwarded BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS team_messages_pinned
  ON team_messages (room_id, pinned_at DESC)
  WHERE pinned_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS team_room_prefs (
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id     UUID NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
  muted_until TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, room_id)
);

-- Each person sees and changes only their own settings, for chats they can see.
ALTER TABLE team_room_prefs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_room_prefs_own ON team_room_prefs;
CREATE POLICY team_room_prefs_own ON team_room_prefs FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.can_view_team_room(room_id));

COMMIT;

NOTIFY pgrst, 'reload schema';
