-- 085: CRM -> website bridge, phases 3-4 (docs/bridge-events.md §12).
--
-- integration_outbox: every call the CRM owes the website (an item
-- status change, an acknowledgement upload). A row is written when staff
-- change a job and delivered right after, then retried with backoff
-- until the website accepts it (or it fails for good). Retries reuse the
-- row's event_id, so the website applies each change once.
--
-- Only the service role uses this table; staff see the outcome on the
-- job (jobs.last_website_status / last_synced_at / sync_error, from 082).
-- Additive only. Safe to re-run. Undo: supabase/undo/085_integration_outbox.undo.sql

CREATE TABLE IF NOT EXISTS public.integration_outbox (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL UNIQUE,
  account_id       UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  job_id           UUID REFERENCES public.jobs(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL,
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until     TIMESTAMPTZ,
  last_error       TEXT,
  result           JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at          TIMESTAMPTZ,
  CONSTRAINT integration_outbox_kind_check CHECK (kind IN ('item_status', 'acknowledgement')),
  CONSTRAINT integration_outbox_status_check CHECK (status IN ('pending', 'sending', 'sent', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_integration_outbox_due
  ON public.integration_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_integration_outbox_job
  ON public.integration_outbox (job_id, created_at);

ALTER TABLE public.integration_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_outbox TO service_role;
