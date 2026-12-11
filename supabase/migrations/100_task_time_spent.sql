-- 100: time spent on a task, in minutes (My tasks -> Today: "How long did it take?").
-- Entered by the person when they mark the task done (quick picks 5 min .. 3 h,
-- or hours + minutes); also editable in the task details. Shown on Done today,
-- Team -> Audit and, later, the detailed monthly report.
--
-- Additive: one nullable column; empty = not entered. Same people who can
-- change a task's status can set it (no extra rule). Capped at 100 hours.
-- Undo: supabase/undo/100_task_time_spent.undo.sql

ALTER TABLE public.action_items
  ADD COLUMN IF NOT EXISTS time_spent_minutes INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'action_items_time_spent_check') THEN
    ALTER TABLE public.action_items
      ADD CONSTRAINT action_items_time_spent_check
      CHECK (time_spent_minutes IS NULL OR time_spent_minutes BETWEEN 0 AND 6000);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
