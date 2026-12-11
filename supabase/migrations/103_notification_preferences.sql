-- 103: each person's alert settings (docs/notifications.md).
-- Which pop-ups and sounds they get: client messages in their chats / for
-- their clients / unassigned, team chat, tasks; sound on or off; quiet
-- hours (India time). The bell list always gets everything.
-- No row = everything on (the CRM's defaults).
--
-- Additive: one new table. A person reads and changes only their own row;
-- the server (service role) reads everyone's to decide who to alert.
-- Undo: supabase/undo/103_notification_preferences.undo.sql

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id         UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  client_my_chats    BOOLEAN NOT NULL DEFAULT true,
  client_my_clients  BOOLEAN NOT NULL DEFAULT true,
  client_unassigned  BOOLEAN NOT NULL DEFAULT true,
  team_chat          BOOLEAN NOT NULL DEFAULT true,
  tasks              BOOLEAN NOT NULL DEFAULT true,
  sound              BOOLEAN NOT NULL DEFAULT true,
  quiet_from         TIME,
  quiet_to           TIME,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_quiet_pair
    CHECK ((quiet_from IS NULL) = (quiet_to IS NULL) AND (quiet_from IS NULL OR quiet_from <> quiet_to))
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_preferences_own_select ON public.notification_preferences;
CREATE POLICY notification_preferences_own_select ON public.notification_preferences
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS notification_preferences_own_insert ON public.notification_preferences;
CREATE POLICY notification_preferences_own_insert ON public.notification_preferences
  FOR INSERT WITH CHECK (user_id = auth.uid() AND is_account_member(account_id));

DROP POLICY IF EXISTS notification_preferences_own_update ON public.notification_preferences;
CREATE POLICY notification_preferences_own_update ON public.notification_preferences
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid() AND is_account_member(account_id));

GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO authenticated;

-- Finding a chat's unread alert for a person (client messages).
CREATE INDEX IF NOT EXISTS idx_notifications_unread_conversation
  ON public.notifications (user_id, (metadata->>'conversation_id'))
  WHERE read = false AND type = 'client_message';

NOTIFY pgrst, 'reload schema';
