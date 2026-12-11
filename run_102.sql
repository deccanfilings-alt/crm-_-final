-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 102 (Workspace: task + client on activity). Not an undo file.

-- 102: the Workspace app can be "working on" a task or a client, not only a
-- job (docs/workspace.md, "Picker: jobs, tasks, clients"). Activity rows
-- remember the task and the client, so time adds up per task and per client.
--
--   workspace_activity.action_item_id  the task picked in the app (or none)
--   workspace_activity.contact_id      the client: picked directly, or taken
--                                      from the picked job / task by the CRM
--
-- Additive: two nullable columns and two indexes. Deleting a task or client
-- keeps the time (link cleared). Same rules as the table: only the server
-- writes; owners read (migration 091).
-- Undo: supabase/undo/102_workspace_task_client.undo.sql

ALTER TABLE public.workspace_activity
  ADD COLUMN IF NOT EXISTS action_item_id UUID REFERENCES public.action_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS contact_id     UUID REFERENCES public.contacts(id)     ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_activity_task
  ON public.workspace_activity (action_item_id) WHERE action_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_activity_contact
  ON public.workspace_activity (account_id, contact_id, started_at) WHERE contact_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- Check (expect: new_columns 2, new_indexes 2, activity_rows = your row count, with_task 0)
SELECT
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'workspace_activity'
       AND column_name IN ('action_item_id', 'contact_id'))                    AS new_columns,
  (SELECT count(*) FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname IN ('idx_workspace_activity_task', 'idx_workspace_activity_contact')) AS new_indexes,
  (SELECT count(*) FROM public.workspace_activity)                             AS activity_rows,
  (SELECT count(*) FROM public.workspace_activity WHERE action_item_id IS NOT NULL) AS with_task;
