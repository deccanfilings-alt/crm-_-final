-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 098 (optional Google Drive / Sheets). Not an undo file.

-- 098: optional Google Drive / Sheets for each person (docs/google.md).
-- Convenience only: client files live on the in-house server, not here.
-- Each person may connect their own Google account (Settings → Google):
-- the CRM can then export lists to a new Google Sheet and save files to
-- a "DF CRM" folder in *their* Drive. Access is limited to files the CRM
-- creates (scope drive.file). The refresh token is stored encrypted
-- (ENCRYPTION_KEY) and is never readable by signed-in users.
--
-- Additive: one new table. Only the server writes.
-- Undo: supabase/undo/098_google_connections.undo.sql

CREATE TABLE IF NOT EXISTS public.google_connections (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  google_email       TEXT NOT NULL,
  scopes             TEXT NOT NULL DEFAULT '',
  refresh_token_enc  TEXT NOT NULL,
  access_token_enc   TEXT,
  access_expires_at  TIMESTAMPTZ,
  drive_folder_id    TEXT,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error')),
  last_error         TEXT,
  last_used_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT google_connections_one_per_user UNIQUE (user_id)
);

ALTER TABLE public.google_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS google_connections_select ON public.google_connections;
-- Your own; owners and Team Leaders see who has connected.
CREATE POLICY google_connections_select ON public.google_connections
  FOR SELECT USING (user_id = auth.uid() OR is_account_member(account_id, 'admin'));
REVOKE ALL ON public.google_connections FROM anon, authenticated;
GRANT SELECT (id, account_id, user_id, google_email, status, last_error, last_used_at, created_at)
  ON public.google_connections TO authenticated;

COMMENT ON TABLE public.google_connections IS
  'Optional per-person Google connection (Drive/Sheets, drive.file scope). Token columns are encrypted and server-only.';

NOTIFY pgrst, 'reload schema';

-- Verification: expect table 1, policy 1, token_hidden true, connections 0
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='google_connections') AS table_exists,
  (SELECT count(*) FROM pg_policies WHERE tablename='google_connections') AS policy,
  NOT has_column_privilege('authenticated', 'public.google_connections', 'refresh_token_enc', 'SELECT') AS token_hidden,
  (SELECT count(*) FROM public.google_connections) AS connections;
