-- 114: Office files for office PCs too: each paired computer can be marked
-- "Office PC" or "Laptop" on the Office files page (owners and Team Leaders).
-- Only a label for the list: approval works the same for both.
--
-- Additive. The CRM works before this runs (the type column is just hidden).
-- Undo: supabase/undo/114_office_computer_kind.undo.sql

BEGIN;

ALTER TABLE workspace_devices
  ADD COLUMN IF NOT EXISTS office_kind text
  CHECK (office_kind IS NULL OR office_kind IN ('office_pc', 'laptop'));

COMMIT;

NOTIFY pgrst, 'reload schema';
