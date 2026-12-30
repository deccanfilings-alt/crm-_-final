-- 112: Team Chat voice and video calls (docs/team-chat.md, "Calls").
--
--   team_calls               one row per call in a chat: who started it, voice or
--                            video, ringing -> active -> ended, and why it ended
--   team_call_participants   who was in it: invited -> joined -> left
--                            (or declined / missed)
--
-- Only who called whom, when and for how long is kept. Calls are never
-- recorded: sound and video go straight between the computers (WebRTC) and
-- never through the CRM's server.
--
-- People see the calls of chats they can see (can_view_team_room). Rows are
-- written only by the CRM's server (/api/team-chat/calls), so there are no
-- insert / update policies.
--
-- Additive: two new tables, nothing else changes. The code already deployed
-- works with and without this (the call buttons stay hidden until it runs).
-- Undo: supabase/undo/112_team_calls.undo.sql

BEGIN;

CREATE TABLE IF NOT EXISTS team_calls (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  room_id     UUID NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
  started_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL DEFAULT 'audio' CHECK (kind IN ('audio', 'video')),
  status      TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'active', 'ended')),
  end_reason  TEXT CHECK (end_reason IN ('completed', 'missed', 'declined', 'cancelled', 'busy', 'failed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS team_calls_room ON team_calls (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS team_calls_open ON team_calls (status) WHERE status <> 'ended';

CREATE TABLE IF NOT EXISTS team_call_participants (
  call_id   UUID NOT NULL REFERENCES team_calls(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  state     TEXT NOT NULL DEFAULT 'invited' CHECK (state IN ('invited', 'joined', 'left', 'declined', 'missed')),
  joined_at TIMESTAMPTZ,
  left_at   TIMESTAMPTZ,
  -- the call window says it is still open every 30 s; a closed tab stops it
  last_seen_at TIMESTAMPTZ,
  PRIMARY KEY (call_id, user_id)
);

CREATE INDEX IF NOT EXISTS team_call_participants_user ON team_call_participants (user_id, state);

ALTER TABLE team_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_call_participants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS team_calls_view ON team_calls;
CREATE POLICY team_calls_view ON team_calls FOR SELECT
  USING (public.can_view_team_room(room_id));

DROP POLICY IF EXISTS team_call_participants_view ON team_call_participants;
CREATE POLICY team_call_participants_view ON team_call_participants FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM team_calls c
    WHERE c.id = team_call_participants.call_id AND public.can_view_team_room(c.room_id)
  ));

COMMIT;

NOTIFY pgrst, 'reload schema';
