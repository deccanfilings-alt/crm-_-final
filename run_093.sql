-- RUN on production (Supabase SQL Editor, project snbziflfpatsizeuvplo). Applies migration 093. Not an undo file.

-- ============================================================
-- 093: a log of every "Handled by" change, and bulk changes that can be
-- undone in one click (docs/work-assignment.md, "Bulk Handled by").
--
--   contact_handler_batches   one row per bulk action (Contacts -> Set
--                             Handled by, suggested handlers, and later
--                             the past-records import). Undo marks it.
--   contact_handler_changes   one row per change of contacts.handled_by,
--                             whoever made it: who, when, old -> new,
--                             source, batch. Written by a trigger, so the
--                             contact form, the API, auto-claims and the
--                             website bridge are all logged the same way.
--   apply_contact_handler_batch / undo_contact_handler_batch
--                             service role only (the CRM API checks the
--                             caller is Team Leader or up).
--
-- Additive: two new tables, one trigger, three functions. contacts gains
-- no columns. Undo: supabase/undo/093_contact_handler_log.undo.sql
-- ============================================================

CREATE TABLE IF NOT EXISTS public.contact_handler_batches (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,
  label         TEXT,
  filters       JSONB,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  change_count  INTEGER NOT NULL DEFAULT 0,
  undone_at     TIMESTAMPTZ,
  undone_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  undone_count  INTEGER,
  CONSTRAINT contact_handler_batches_source_check CHECK (source IN ('bulk', 'suggested', 'import')),
  CONSTRAINT contact_handler_batches_label_len CHECK (label IS NULL OR length(label) <= 300)
);
CREATE INDEX IF NOT EXISTS idx_contact_handler_batches_account
  ON public.contact_handler_batches (account_id, created_at DESC);

-- old/new/changed_by have no foreign keys on purpose: the history stays
-- readable after a person leaves the team.
CREATE TABLE IF NOT EXISTS public.contact_handler_changes (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id      UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id      UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  old_handled_by  UUID,
  new_handled_by  UUID,
  changed_by      UUID,
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  source          TEXT NOT NULL,
  batch_id        UUID REFERENCES public.contact_handler_batches(id) ON DELETE SET NULL,
  CONSTRAINT contact_handler_changes_source_check
    CHECK (source IN ('manual', 'auto', 'bulk', 'suggested', 'import', 'undo'))
);
CREATE INDEX IF NOT EXISTS idx_contact_handler_changes_contact
  ON public.contact_handler_changes (account_id, contact_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_handler_changes_batch
  ON public.contact_handler_changes (batch_id);

ALTER TABLE public.contact_handler_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_handler_changes ENABLE ROW LEVEL SECURITY;

-- Team Leaders and owners read; nobody writes except through the
-- trigger and the functions below.
DROP POLICY IF EXISTS contact_handler_batches_select ON public.contact_handler_batches;
CREATE POLICY contact_handler_batches_select ON public.contact_handler_batches FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS contact_handler_changes_select ON public.contact_handler_changes;
CREATE POLICY contact_handler_changes_select ON public.contact_handler_changes FOR SELECT
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON public.contact_handler_batches FROM anon, authenticated;
REVOKE ALL ON public.contact_handler_changes FROM anon, authenticated;
GRANT SELECT ON public.contact_handler_batches TO authenticated;
GRANT SELECT ON public.contact_handler_changes TO authenticated;
GRANT ALL ON public.contact_handler_batches TO service_role;
GRANT ALL ON public.contact_handler_changes TO service_role;

-- ------------------------------------------------------------
-- The log trigger. The bulk functions say which batch / source /
-- person through transaction-local settings; anything else is
-- "manual" (a signed-in person) or "auto" (the system).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_contact_handler_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source TEXT := nullif(current_setting('app.handler_source', true), '');
  v_batch  TEXT := nullif(current_setting('app.handler_batch', true), '');
  v_actor  TEXT := nullif(current_setting('app.handler_actor', true), '');
  v_uid    UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.handled_by IS NOT DISTINCT FROM OLD.handled_by THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.handled_by IS NULL THEN
    RETURN NEW;
  END IF;
  BEGIN
    v_uid := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    v_uid := NULL;
  END;
  INSERT INTO public.contact_handler_changes
    (account_id, contact_id, old_handled_by, new_handled_by, changed_by, source, batch_id)
  VALUES (
    NEW.account_id,
    NEW.id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.handled_by END,
    NEW.handled_by,
    coalesce(v_actor::uuid, v_uid),
    coalesce(v_source, CASE WHEN v_uid IS NULL THEN 'auto' ELSE 'manual' END),
    v_batch::uuid
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_contacts_handler_log ON public.contacts;
CREATE TRIGGER trg_contacts_handler_log
  AFTER INSERT OR UPDATE OF handled_by ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.log_contact_handler_change();

-- ------------------------------------------------------------
-- Apply a bulk change: p_changes = [{contact_id, from, to}, ...].
-- A client is changed only if its handler is still `from` (so a change
-- made by someone else after the preview is never overwritten).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_contact_handler_batch(
  p_account UUID, p_actor UUID, p_source TEXT, p_label TEXT, p_filters JSONB, p_changes JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_batch UUID := gen_random_uuid();
  v_n     INTEGER;
BEGIN
  IF p_source NOT IN ('bulk', 'suggested', 'import') THEN
    RAISE EXCEPTION 'unknown source %', p_source USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'changes must be an array' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_changes) AS x(contact_id UUID, "from" UUID, "to" UUID)
    WHERE x."to" IS NULL
       OR NOT EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = x."to" AND p.account_id = p_account)
  ) THEN
    RAISE EXCEPTION 'every new handler must be a member of the account' USING ERRCODE = '22023';
  END IF;

  INSERT INTO contact_handler_batches (id, account_id, source, label, filters, created_by)
  VALUES (v_batch, p_account, p_source, left(p_label, 300), p_filters, p_actor);

  PERFORM set_config('app.handler_source', p_source, true);
  PERFORM set_config('app.handler_batch', v_batch::text, true);
  PERFORM set_config('app.handler_actor', coalesce(p_actor::text, ''), true);

  UPDATE contacts c
     SET handled_by = x."to", updated_at = now()
    FROM jsonb_to_recordset(p_changes) AS x(contact_id UUID, "from" UUID, "to" UUID)
   WHERE c.id = x.contact_id
     AND c.account_id = p_account
     AND c.handled_by IS NOT DISTINCT FROM x."from"
     AND c.handled_by IS DISTINCT FROM x."to";
  GET DIAGNOSTICS v_n = ROW_COUNT;

  PERFORM set_config('app.handler_source', '', true);
  PERFORM set_config('app.handler_batch', '', true);
  PERFORM set_config('app.handler_actor', '', true);

  UPDATE contact_handler_batches SET change_count = v_n WHERE id = v_batch;
  RETURN jsonb_build_object('batch_id', v_batch, 'changed', v_n);
END;
$$;

-- ------------------------------------------------------------
-- Undo a batch: each client goes back to its handler from before the
-- batch, unless someone has changed it since (those are left alone and
-- counted as "kept"). A handler who has left the team comes back as empty.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.undo_contact_handler_batch(
  p_account UUID, p_batch UUID, p_actor UUID
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_b      contact_handler_batches%ROWTYPE;
  v_n      INTEGER;
  v_total  INTEGER;
BEGIN
  SELECT * INTO v_b FROM contact_handler_batches
   WHERE id = p_batch AND account_id = p_account
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.undone_at IS NOT NULL THEN
    RETURN jsonb_build_object('already_undone', true, 'reverted', 0, 'kept', 0);
  END IF;

  PERFORM set_config('app.handler_source', 'undo', true);
  PERFORM set_config('app.handler_batch', p_batch::text, true);
  PERFORM set_config('app.handler_actor', coalesce(p_actor::text, ''), true);

  WITH ch AS (
    SELECT DISTINCT ON (contact_id) contact_id, old_handled_by, new_handled_by
      FROM contact_handler_changes
     WHERE batch_id = p_batch AND source <> 'undo'
     ORDER BY contact_id, id
  )
  UPDATE contacts c
     SET handled_by = CASE
           WHEN ch.old_handled_by IS NULL THEN NULL
           WHEN EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = ch.old_handled_by AND p.account_id = p_account)
             THEN ch.old_handled_by
           ELSE NULL END,
         updated_at = now()
    FROM ch
   WHERE c.id = ch.contact_id
     AND c.account_id = p_account
     AND c.handled_by IS NOT DISTINCT FROM ch.new_handled_by;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  PERFORM set_config('app.handler_source', '', true);
  PERFORM set_config('app.handler_batch', '', true);
  PERFORM set_config('app.handler_actor', '', true);

  SELECT count(DISTINCT contact_id) INTO v_total
    FROM contact_handler_changes WHERE batch_id = p_batch AND source <> 'undo';

  UPDATE contact_handler_batches
     SET undone_at = now(), undone_by = p_actor, undone_count = v_n
   WHERE id = p_batch;
  RETURN jsonb_build_object('already_undone', false, 'reverted', v_n, 'kept', greatest(v_total - v_n, 0));
END;
$$;

REVOKE ALL ON FUNCTION public.apply_contact_handler_batch(UUID, UUID, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.undo_contact_handler_batch(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_contact_handler_batch(UUID, UUID, TEXT, TEXT, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.undo_contact_handler_batch(UUID, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.log_contact_handler_change() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Verification: expect tables 2, trigger 1, functions 3, rows_logged 0, anon_can_run false.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
     AND table_name IN ('contact_handler_batches', 'contact_handler_changes')) AS tables,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_contacts_handler_log') AS trigger,
  (SELECT count(*) FROM pg_proc WHERE proname IN ('log_contact_handler_change', 'apply_contact_handler_batch', 'undo_contact_handler_batch')) AS functions,
  (SELECT count(*) FROM public.contact_handler_changes) AS rows_logged,
  has_function_privilege('anon', 'public.apply_contact_handler_batch(uuid, uuid, text, text, jsonb, jsonb)', 'EXECUTE') AS anon_can_run;
