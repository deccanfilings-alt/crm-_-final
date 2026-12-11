-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 104 (web push). Not an undo file.

-- 104: browsers that get alerts while the CRM is closed (web push).
-- docs/notifications.md. One row per browser a person turned alerts on in.
-- Only the server (service role) reads or writes this table: the CRM's
-- /api/push route checks who is signed in, then saves the browser for them.
-- No policies on purpose, so signed-in users can't read anyone's rows.
--
-- Additive: one new table. Undo: supabase/undo/104_push_subscriptions.undo.sql

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- The browser's push address and its encryption keys (from the browser).
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Check (expect: push_table 1, rls_on true, policies 0, user_can_read false)
SELECT
  (SELECT count(*) FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'push_subscriptions')            AS push_table,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.push_subscriptions'::regclass) AS rls_on,
  (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'push_subscriptions')               AS policies,
  has_table_privilege('authenticated', 'public.push_subscriptions', 'SELECT')        AS user_can_read;
