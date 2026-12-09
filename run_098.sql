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

-- The CRM's own Google sign-in key (one per account, from Google Cloud
-- Console), entered by the owner in Settings → Google Drive & Sheets.
-- Falls back to GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the environment.
CREATE TABLE IF NOT EXISTS public.google_app_settings (
  account_id         UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  client_id          TEXT NOT NULL CHECK (client_id ~ '^[0-9A-Za-z._-]+\.apps\.googleusercontent\.com$'),
  client_secret_enc  TEXT NOT NULL,
  updated_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.google_app_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS google_app_settings_select ON public.google_app_settings;
CREATE POLICY google_app_settings_select ON public.google_app_settings
  FOR SELECT USING (is_account_member(account_id, 'owner'));
REVOKE ALL ON public.google_app_settings FROM anon, authenticated;
GRANT SELECT (account_id, client_id, updated_at) ON public.google_app_settings TO authenticated;

COMMENT ON TABLE public.google_app_settings IS
  'The CRM''s Google OAuth client per account (owner-entered). client_secret_enc is encrypted and server-only.';

NOTIFY pgrst, 'reload schema';

-- Verification: expect tables 2, policies 2, secrets_hidden true, connections 0
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('google_connections','google_app_settings')) AS tables,
  (SELECT count(*) FROM pg_policies WHERE tablename IN ('google_connections','google_app_settings')) AS policies,
  (NOT has_column_privilege('authenticated', 'public.google_connections', 'refresh_token_enc', 'SELECT')
   AND NOT has_column_privilege('authenticated', 'public.google_app_settings', 'client_secret_enc', 'SELECT')) AS secrets_hidden,
  (SELECT count(*) FROM public.google_connections) AS connections;
