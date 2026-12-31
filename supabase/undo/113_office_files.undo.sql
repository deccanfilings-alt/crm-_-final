-- Undo 113: removes Office files (servers, folders, connections, the file log
-- and laptop approvals). The file log is lost: export it first if needed.
-- Files on the office PC are not touched.

BEGIN;

DROP TABLE IF EXISTS office_file_log;
DROP TABLE IF EXISTS office_sessions;
DROP TABLE IF EXISTS office_folders;
DROP TABLE IF EXISTS office_servers;
ALTER TABLE workspace_devices DROP COLUMN IF EXISTS office_files_approved_by;
ALTER TABLE workspace_devices DROP COLUMN IF EXISTS office_files_approved_at;

COMMIT;

NOTIFY pgrst, 'reload schema';
