-- 082: Jobs (CRM <-> website bridge, phase 1).
--
-- One job = one service a client bought on the website (one website
-- order item), tracked through filing stages in the CRM. Phase 1 adds
-- the tables, the private acknowledgement bucket and the Jobs screen;
-- website events and syncing come in later phases.
--
-- Access, same model as action_items:
--   read             any member of the account (viewers included)
--   create / change  Team Member (agent) and up
--   delete           Team Leader (admin) and up
-- job_events is an append-only history: members read, agents add,
-- nobody edits or deletes.
--
-- Additive only. Safe to re-run.

-- ------------------------------------------------------------
-- 1. jobs
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.jobs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id           UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  website_order_id     TEXT NOT NULL,
  website_item_id      INTEGER,
  service_name         TEXT NOT NULL,
  stage                TEXT NOT NULL DEFAULT 'new',
  stage_reason         TEXT,
  assignee_id          UUID REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  due_date             DATE,
  amount               NUMERIC(12,2),
  currency             TEXT DEFAULT 'INR',
  notes                TEXT,
  ack_number           TEXT,
  ack_file_path        TEXT,
  closed_at            TIMESTAMPTZ,
  last_website_status  TEXT,
  last_synced_at       TIMESTAMPTZ,
  sync_error           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT jobs_stage_check CHECK (stage IN (
    'new', 'awaiting_client', 'docs_received', 'preparing',
    'review', 'filed', 'closed', 'cancelled'
  )),
  -- A closed job always has its acknowledgement on file.
  CONSTRAINT jobs_closed_needs_ack CHECK (stage <> 'closed' OR ack_file_path IS NOT NULL),
  CONSTRAINT jobs_awaiting_needs_reason CHECK (
    stage <> 'awaiting_client' OR length(btrim(coalesce(stage_reason, ''))) > 0
  ),
  CONSTRAINT jobs_service_name_len CHECK (length(service_name) BETWEEN 1 AND 200),
  CONSTRAINT jobs_order_id_len CHECK (length(website_order_id) BETWEEN 1 AND 64)
);

-- One job per order item; the NULL item (whole-order job) is unique too.
CREATE UNIQUE INDEX IF NOT EXISTS jobs_account_order_item_key
  ON public.jobs (account_id, website_order_id, website_item_id) NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS idx_jobs_account_stage    ON public.jobs (account_id, stage);
CREATE INDEX IF NOT EXISTS idx_jobs_account_assignee ON public.jobs (account_id, assignee_id, stage);
CREATE INDEX IF NOT EXISTS idx_jobs_account_due      ON public.jobs (account_id, due_date);
CREATE INDEX IF NOT EXISTS idx_jobs_contact          ON public.jobs (contact_id);

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS jobs_select ON public.jobs;
CREATE POLICY jobs_select ON public.jobs FOR SELECT
  USING (is_account_member(account_id));

-- Writers must be agents in the job's account, and an assignee (if
-- any) must belong to that same account.
DROP POLICY IF EXISTS jobs_insert ON public.jobs;
CREATE POLICY jobs_insert ON public.jobs FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND (assignee_id IS NULL OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = assignee_id AND p.account_id = jobs.account_id))
  );

DROP POLICY IF EXISTS jobs_update ON public.jobs;
CREATE POLICY jobs_update ON public.jobs FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND (assignee_id IS NULL OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = assignee_id AND p.account_id = jobs.account_id))
  );

DROP POLICY IF EXISTS jobs_delete ON public.jobs;
CREATE POLICY jobs_delete ON public.jobs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Keep updated_at current on every change.
CREATE OR REPLACE FUNCTION public.jobs_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jobs_touch_updated_at ON public.jobs;
CREATE TRIGGER jobs_touch_updated_at
  BEFORE UPDATE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.jobs_touch_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.jobs TO authenticated;

-- ------------------------------------------------------------
-- 2. job_events (append-only history)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  actor_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type  TEXT NOT NULL,
  from_stage  TEXT,
  to_stage    TEXT,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT job_events_type_len CHECK (length(event_type) BETWEEN 1 AND 64)
);

CREATE INDEX IF NOT EXISTS idx_job_events_job ON public.job_events (job_id, created_at DESC);

ALTER TABLE public.job_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS job_events_select ON public.job_events;
CREATE POLICY job_events_select ON public.job_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.jobs j
    WHERE j.id = job_events.job_id AND is_account_member(j.account_id)));

-- Agents add events for their own account's jobs, as themselves.
-- (Website/system events are written with the service role.)
DROP POLICY IF EXISTS job_events_insert ON public.job_events;
CREATE POLICY job_events_insert ON public.job_events FOR INSERT
  WITH CHECK (
    actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.jobs j
      WHERE j.id = job_events.job_id AND is_account_member(j.account_id, 'agent'))
  );

-- No UPDATE / DELETE policies: history can't be rewritten.
GRANT SELECT, INSERT ON public.job_events TO authenticated;

-- ------------------------------------------------------------
-- 3. Tasks can belong to a job
-- ------------------------------------------------------------
ALTER TABLE public.action_items
  ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_action_items_job ON public.action_items (job_id);

-- ------------------------------------------------------------
-- 4. Private bucket for filing acknowledgements
--    Path: account-<account_id>/<job_id>/<file>
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'job-acknowledgements',
  'job-acknowledgements',
  false,
  10485760, -- 10 MB
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "job acks: members read" ON storage.objects;
CREATE POLICY "job acks: members read" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'job-acknowledgements'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1])
  );

DROP POLICY IF EXISTS "job acks: agents upload" ON storage.objects;
CREATE POLICY "job acks: agents upload" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'job-acknowledgements'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1])
  );

-- No UPDATE / DELETE policies: an uploaded acknowledgement is a record.
-- A replacement is a new file; the job points at the latest one.
