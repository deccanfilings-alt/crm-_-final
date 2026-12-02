-- 084: Website -> CRM bridge, phase 2 (docs/bridge-events.md).
--
-- 1. integration_inbox_events: every website event the CRM has seen,
--    keyed by event_id, so a retried or doubled event is applied once.
--    A row is claimed as 'processing' before the event is applied and
--    finished as 'processed' / 'ignored'; a failed attempt is marked
--    'failed' so the next retry can take it over.
-- 2. jobs.service_id / jobs.service_category: the website service the
--    job is for (carried by order_paid).
--
-- Only the service role (the webhook) uses the inbox table.
-- Additive only. Safe to re-run. Undo: supabase/undo/084_integration_inbox_events.undo.sql

CREATE TABLE IF NOT EXISTS public.integration_inbox_events (
  event_id      UUID PRIMARY KEY,
  source        TEXT NOT NULL DEFAULT 'website',
  event_type    TEXT NOT NULL,
  order_id      TEXT,
  payload_hash  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'processing',
  result        JSONB,
  error         TEXT,
  attempts      INTEGER NOT NULL DEFAULT 1,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at  TIMESTAMPTZ,
  CONSTRAINT integration_inbox_status_check
    CHECK (status IN ('processing', 'processed', 'ignored', 'failed')),
  CONSTRAINT integration_inbox_event_type_len CHECK (length(event_type) BETWEEN 1 AND 64),
  CONSTRAINT integration_inbox_hash_len CHECK (length(payload_hash) = 64)
);

CREATE INDEX IF NOT EXISTS idx_integration_inbox_order
  ON public.integration_inbox_events (order_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_inbox_status
  ON public.integration_inbox_events (status, updated_at);

ALTER TABLE public.integration_inbox_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_inbox_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_inbox_events TO service_role;

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS service_id INTEGER;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS service_category TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_service_category_len') THEN
    ALTER TABLE public.jobs
      ADD CONSTRAINT jobs_service_category_len
      CHECK (service_category IS NULL OR length(service_category) BETWEEN 1 AND 100);
  END IF;
END $$;
