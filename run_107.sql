-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 107 (compliance period board). Not an undo file.

-- 107: compliance period board (docs/work-assignment.md, "Compliance calendar").
-- On the tasks the calendar makes, three optional notes for the board:
--   docs_received_on  the day the client's documents came in
--   filed_on          the day the return was filed (the task is Done)
--   arn               the acknowledgement number, if someone types it
-- Additive: nullable columns only. The person doing a task may set them
-- (the 060 guard only protects title, person, dates, priority and links).
-- Undo: supabase/undo/107_compliance_filed.undo.sql

ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS docs_received_on DATE,
  ADD COLUMN IF NOT EXISTS filed_on DATE,
  ADD COLUMN IF NOT EXISTS arn TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'action_items_arn_length') THEN
    ALTER TABLE action_items ADD CONSTRAINT action_items_arn_length CHECK (arn IS NULL OR length(arn) <= 60);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- Check (expect: 3 | 1 | <number of tasks>)
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'action_items'
     AND column_name IN ('docs_received_on', 'filed_on', 'arn'))::int AS new_columns,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'action_items_arn_length')::int AS arn_check,
  (SELECT count(*) FROM action_items)::int AS tasks;
