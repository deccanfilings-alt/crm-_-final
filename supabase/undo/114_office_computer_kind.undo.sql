-- Undo 114: removes the Office PC / Laptop label. Approvals are kept.

BEGIN;

ALTER TABLE workspace_devices DROP COLUMN IF EXISTS office_kind;

COMMIT;

NOTIFY pgrst, 'reload schema';
