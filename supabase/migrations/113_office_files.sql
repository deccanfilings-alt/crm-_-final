-- 113: Office files: open the office PC's shared folders from home through the
-- Workspace app (docs/office-files.md).
--
--   office_servers     the office PC that shares folders: a paired Workspace
--                      app turned into the "office server" by an owner
--   office_folders     the folders it shares (name only: the folder's path
--                      on the PC never leaves the PC), and which roles see them
--   office_sessions    one row per laptop connection: the connection offer /
--                      answer the two apps swap, and when it runs out
--   office_file_log    who opened, downloaded or uploaded which file, when,
--                      and from which laptop
--   workspace_devices  + office_files_approved_at / _by: laptops approved for
--                      office files by an owner or Team Leader
--
-- Files go straight between the office PC and the laptop (WebRTC, encrypted)
-- and are never stored by the CRM.
--
-- Rows are written only by the CRM's server (/api/workspace/office/*,
-- /api/office-files/*), so there are no insert / update policies.
-- Everyone in the account may read servers and folders (names only);
-- the file log is owners only (it is tracking data, like 091).
--
-- Additive: four new tables and two new columns; nothing else changes.
-- The code already deployed works with and without this.
-- Undo: supabase/undo/113_office_files.undo.sql

BEGIN;

CREATE TABLE IF NOT EXISTS office_servers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id     UUID NOT NULL REFERENCES workspace_devices(id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ,
  app_version   TEXT,
  disabled_at   TIMESTAMPTZ
);

-- One office server at a time per account.
CREATE UNIQUE INDEX IF NOT EXISTS office_servers_one_active
  ON office_servers (account_id) WHERE disabled_at IS NULL;

CREATE TABLE IF NOT EXISTS office_folders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  server_id   UUID NOT NULL REFERENCES office_servers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- Roles that see it besides owners ('admin' = Team Leader, 'agent', 'viewer').
  roles       TEXT[] NOT NULL DEFAULT '{}',
  view_only   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS office_folders_server ON office_folders (server_id) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS office_sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  server_id    UUID NOT NULL REFERENCES office_servers(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id    UUID NOT NULL REFERENCES workspace_devices(id) ON DELETE CASCADE,
  offer        TEXT,
  answer       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at  TIMESTAMPTZ,
  expires_at   TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS office_sessions_waiting
  ON office_sessions (server_id, created_at) WHERE answer IS NULL AND ended_at IS NULL;

CREATE TABLE IF NOT EXISTS office_file_log (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Kept when a login or laptop is deleted: the log is the record.
  user_id      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  device_id    UUID REFERENCES workspace_devices(id) ON DELETE SET NULL,
  folder_id    UUID REFERENCES office_folders(id) ON DELETE SET NULL,
  user_name    TEXT,
  device_name  TEXT,
  folder_name  TEXT,
  path         TEXT NOT NULL CHECK (length(path) <= 1000),
  action       TEXT NOT NULL CHECK (action IN ('open', 'download', 'upload')),
  bytes        BIGINT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS office_file_log_account ON office_file_log (account_id, created_at DESC);

ALTER TABLE workspace_devices ADD COLUMN IF NOT EXISTS office_files_approved_at TIMESTAMPTZ;
ALTER TABLE workspace_devices ADD COLUMN IF NOT EXISTS office_files_approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE office_servers  ENABLE ROW LEVEL SECURITY;
ALTER TABLE office_folders  ENABLE ROW LEVEL SECURITY;
ALTER TABLE office_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE office_file_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS office_servers_select ON office_servers;
CREATE POLICY office_servers_select ON office_servers FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS office_folders_select ON office_folders;
CREATE POLICY office_folders_select ON office_folders FOR SELECT
  USING (is_account_member(account_id));

-- office_sessions: no policies (server only; it holds connection details).

DROP POLICY IF EXISTS office_file_log_select ON office_file_log;
CREATE POLICY office_file_log_select ON office_file_log FOR SELECT
  USING (is_account_member(account_id, 'owner'));

COMMIT;

NOTIFY pgrst, 'reload schema';
