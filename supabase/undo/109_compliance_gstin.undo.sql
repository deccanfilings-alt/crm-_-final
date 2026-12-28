-- Undo 109: back to one filing per client, one task per client/filing/period.
-- Stops without changing anything if a client has the same filing for two
-- GSTINs (or two such tasks exist): remove the extra ones first, e.g. on the
-- client's Compliance tab. Filings and tasks stay; only the GSTIN and
-- business name written on them are dropped.

BEGIN;

DO $$
DECLARE
  dup_links INTEGER;
  dup_tasks INTEGER;
BEGIN
  SELECT count(*) INTO dup_links FROM (
    SELECT 1 FROM client_compliances GROUP BY contact_id, compliance_type_id HAVING count(*) > 1
  ) d;
  SELECT count(*) INTO dup_tasks FROM (
    SELECT 1 FROM action_items WHERE compliance_type_id IS NOT NULL
    GROUP BY contact_id, compliance_type_id, compliance_period HAVING count(*) > 1
  ) d;
  IF dup_links > 0 OR dup_tasks > 0 THEN
    RAISE EXCEPTION 'Undo 109 stopped: % client filing(s) and % task group(s) exist for more than one GSTIN. Remove the extra ones first.', dup_links, dup_tasks;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS action_items_compliance_once
  ON action_items(contact_id, compliance_type_id, compliance_period)
  WHERE compliance_type_id IS NOT NULL;
DROP INDEX IF EXISTS action_items_compliance_once_gstin;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_compliances_contact_id_compliance_type_id_key') THEN
    ALTER TABLE client_compliances
      ADD CONSTRAINT client_compliances_contact_id_compliance_type_id_key UNIQUE (contact_id, compliance_type_id);
  END IF;
END $$;
ALTER TABLE client_compliances DROP CONSTRAINT IF EXISTS client_compliances_contact_type_gstin_key;

ALTER TABLE action_items DROP COLUMN IF EXISTS compliance_gstin;
ALTER TABLE client_compliances DROP COLUMN IF EXISTS business_name;
ALTER TABLE client_compliances DROP COLUMN IF EXISTS gstin;

COMMIT;

NOTIFY pgrst, 'reload schema';
