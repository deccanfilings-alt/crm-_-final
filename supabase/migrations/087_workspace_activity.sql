-- 087: Deccan Filings Workspace (desktop app) — devices and activity.
--
-- docs/workspace.md §7. The Workspace app sends browsing time per job
-- (domain + path only, masked titles) to the CRM. Three tables:
--
--   workspace_pairing_codes  one-time codes (10 min) a logged-in user
--                            makes in the CRM and types into the app
--   workspace_devices        one row per paired app; only the SHA-256
--                            of the device token is stored
--   workspace_activity       activity segments; id comes from the app,
--                            so re-sending a batch is harmless
--
-- Access:
--   read   a user reads their own rows; Team Leader (admin) and owner
--          read every row in the account
--   write  only the server (service role) through /api/workspace/*;
--          no insert/update/delete policies for signed-in users
--
-- Additive only. Safe to re-run. Undo: supabase/undo/087_workspace_activity.undo.sql

-- ------------------------------------------------------------
-- 1. workspace_pairing_codes
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_pairing_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_pairing_user ON public.workspace_pairing_codes (user_id, created_at);

ALTER TABLE public.workspace_pairing_codes ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role touches pairing codes.
REVOKE ALL ON public.workspace_pairing_codes FROM anon, authenticated;
GRANT ALL ON public.workspace_pairing_codes TO service_role;

-- ------------------------------------------------------------
-- 2. workspace_devices
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_devices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_name   TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  CONSTRAINT workspace_devices_name_len CHECK (length(device_name) BETWEEN 1 AND 100)
);

CREATE INDEX IF NOT EXISTS idx_workspace_devices_account ON public.workspace_devices (account_id, user_id);

ALTER TABLE public.workspace_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_devices_select ON public.workspace_devices;
CREATE POLICY workspace_devices_select ON public.workspace_devices FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

-- token_hash is never needed by the browser.
REVOKE ALL ON public.workspace_devices FROM anon, authenticated;
GRANT SELECT (id, account_id, user_id, device_name, created_at, last_seen_at, revoked_at)
  ON public.workspace_devices TO authenticated;
GRANT ALL ON public.workspace_devices TO service_role;

-- ------------------------------------------------------------
-- 3. workspace_activity
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_activity (
  id              UUID PRIMARY KEY,
  account_id      UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id       UUID NOT NULL REFERENCES public.workspace_devices(id) ON DELETE CASCADE,
  job_id          UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  domain          TEXT NOT NULL,
  path            TEXT,
  title           TEXT,
  category        TEXT NOT NULL,
  started_at      TIMESTAMPTZ NOT NULL,
  ended_at        TIMESTAMPTZ NOT NULL,
  active_seconds  INTEGER NOT NULL DEFAULT 0,
  idle_seconds    INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT workspace_activity_category_check
    CHECK (category IN ('portal', 'work', 'non_work', 'other', 'break', 'external')),
  CONSTRAINT workspace_activity_times_check CHECK (ended_at >= started_at),
  CONSTRAINT workspace_activity_seconds_check
    CHECK (active_seconds >= 0 AND idle_seconds >= 0 AND active_seconds + idle_seconds <= 86400),
  CONSTRAINT workspace_activity_domain_len CHECK (length(domain) BETWEEN 1 AND 253),
  CONSTRAINT workspace_activity_path_len CHECK (path IS NULL OR length(path) <= 500),
  CONSTRAINT workspace_activity_title_len CHECK (title IS NULL OR length(title) <= 300)
);

CREATE INDEX IF NOT EXISTS idx_workspace_activity_user_time
  ON public.workspace_activity (account_id, user_id, started_at);
CREATE INDEX IF NOT EXISTS idx_workspace_activity_job
  ON public.workspace_activity (job_id);
CREATE INDEX IF NOT EXISTS idx_workspace_activity_created
  ON public.workspace_activity (created_at);

ALTER TABLE public.workspace_activity ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_activity_select ON public.workspace_activity;
CREATE POLICY workspace_activity_select ON public.workspace_activity FOR SELECT
  USING (
    (user_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

REVOKE ALL ON public.workspace_activity FROM anon, authenticated;
GRANT SELECT ON public.workspace_activity TO authenticated;
GRANT ALL ON public.workspace_activity TO service_role;

NOTIFY pgrst, 'reload schema';
