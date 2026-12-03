-- UNDO for 086_whatsapp_website_copies.sql
--
-- ⚠️ Back up first (node scripts/backup-prod.ts).
-- Website copies already in chats stay (they are ordinary messages); they
-- just lose the "Website · Order #…" label. Early statuses still waiting
-- in the backlog are lost (those messages keep showing one tick).
--
-- Turn the website switch off first (CRM_SEND_WHATSAPP_COPIES=false). The
-- CRM code keeps working without these: copies are stored without the
-- label and early statuses are dropped, as before.

BEGIN;
DROP TABLE IF EXISTS public.whatsapp_status_backlog;
ALTER TABLE public.messages
  DROP COLUMN IF EXISTS website_order_id,
  DROP COLUMN IF EXISTS origin;
COMMIT;

NOTIFY pgrst, 'reload schema';
