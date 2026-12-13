-- UNDO for 106 (compliance calendar). Removes the calendar, the clients'
-- filing lists and extensions. Tasks it made stay, as ordinary tasks
-- (their compliance columns are dropped).

DROP INDEX IF EXISTS action_items_compliance_once;
ALTER TABLE action_items
  DROP COLUMN IF EXISTS legal_due_date,
  DROP COLUMN IF EXISTS compliance_period,
  DROP COLUMN IF EXISTS compliance_type_id;

DROP TABLE IF EXISTS client_compliances;
DROP TABLE IF EXISTS compliance_due_overrides;
DROP TABLE IF EXISTS compliance_types;

NOTIFY pgrst, 'reload schema';
