-- 086: website WhatsApp copies in CRM chats (bridge event whatsapp_sent,
-- docs/bridge-events.md §4.6).
--
-- 1. messages.origin / messages.website_order_id: a copy of a template the
--    website sent the client is stored as an outbound 'bot' message with
--    origin = 'website' (shown as "Website" in the chat) and, when the
--    message was about an order, that order's id.
-- 2. whatsapp_status_backlog: Meta's sent / delivered / read webhooks can
--    arrive before the copy does. Statuses for message ids the CRM doesn't
--    have yet are kept here (48 h) and applied when the copy is inserted.
--    Only the service role (webhook, bridge) uses this table.
--
-- Additive only: two nullable columns (no default, no rewrite of messages)
-- and one new table. Safe to re-run.
-- Undo: supabase/undo/086_whatsapp_website_copies.undo.sql

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS origin TEXT,
  ADD COLUMN IF NOT EXISTS website_order_id TEXT;

COMMENT ON COLUMN public.messages.origin IS
  'Who sent an outbound message outside the CRM: ''website'' = a template the website sent through Meta (bridge whatsapp_sent). NULL = sent from the CRM or received.';
COMMENT ON COLUMN public.messages.website_order_id IS
  'Website order the message was about (bridge whatsapp_sent), if any.';

CREATE TABLE IF NOT EXISTS public.whatsapp_status_backlog (
  message_id       TEXT NOT NULL,
  status           TEXT NOT NULL,
  phone_number_id  TEXT,
  error_details    JSONB,
  status_at        TIMESTAMPTZ NOT NULL,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, status),
  CONSTRAINT whatsapp_status_backlog_status_check
    CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_status_backlog_received
  ON public.whatsapp_status_backlog (received_at);

ALTER TABLE public.whatsapp_status_backlog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_status_backlog FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_status_backlog TO service_role;

NOTIFY pgrst, 'reload schema';
