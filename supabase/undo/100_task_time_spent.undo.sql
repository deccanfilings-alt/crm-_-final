-- UNDO 100: removes "time spent" from tasks (the minutes entered are lost).
ALTER TABLE public.action_items DROP CONSTRAINT IF EXISTS action_items_time_spent_check;
ALTER TABLE public.action_items DROP COLUMN IF EXISTS time_spent_minutes;
NOTIFY pgrst, 'reload schema';
