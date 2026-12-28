-- 109: one client, several GSTINs (docs/work-assignment.md, "Compliance calendar").
-- One mobile number can own several businesses, each with its own GSTIN and
-- its own GST returns. Until now a client could have each filing once, and
-- each filing made one task per period. Now the GSTIN is part of both:
--
--   client_compliances.gstin          '' = the client's only / main registration
--   client_compliances.business_name  shown on the tasks ("· Sri Sai Traders")
--   action_items.compliance_gstin     which GSTIN a compliance task is for
--
-- Rules after this: one filing per client per GSTIN; one task per client,
-- filing, period and GSTIN. Existing rows get '' and behave exactly as before.
--
-- Additive: two columns on each table, nothing removed. The two "only once"
-- rules are swapped for wider ones (the new one is created before the old one
-- is dropped). The code already deployed works with and without this.
-- Undo: supabase/undo/109_compliance_gstin.undo.sql

BEGIN;

ALTER TABLE client_compliances
  ADD COLUMN IF NOT EXISTS gstin TEXT NOT NULL DEFAULT ''
    CONSTRAINT client_compliances_gstin_format CHECK (gstin = '' OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  ADD COLUMN IF NOT EXISTS business_name TEXT
    CONSTRAINT client_compliances_business_name_len CHECK (business_name IS NULL OR length(business_name) <= 200);

ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS compliance_gstin TEXT NOT NULL DEFAULT '';

-- One filing per client per GSTIN.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_compliances_contact_type_gstin_key') THEN
    ALTER TABLE client_compliances
      ADD CONSTRAINT client_compliances_contact_type_gstin_key UNIQUE (contact_id, compliance_type_id, gstin);
  END IF;
END $$;
-- Drop the old "once per client" rule, whatever it is called.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'client_compliances'::regclass
      AND con.contype = 'u'
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
           FROM unnest(con.conkey) k JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k)
          = ARRAY['compliance_type_id', 'contact_id']
  LOOP
    EXECUTE format('ALTER TABLE client_compliances DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- One task per client, filing, period and GSTIN.
CREATE UNIQUE INDEX IF NOT EXISTS action_items_compliance_once_gstin
  ON action_items(contact_id, compliance_type_id, compliance_period, compliance_gstin)
  WHERE compliance_type_id IS NOT NULL;
DROP INDEX IF EXISTS action_items_compliance_once;

COMMIT;

NOTIFY pgrst, 'reload schema';
