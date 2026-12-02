-- UNDO for 081_default_currency_inr.sql (already applied to production on 2 Dec 2026)
-- Restores the old column defaults. New deals / accounts would default
-- to USD again.
--
-- Data: 081 also moved accounts and quotation settings from 'USD' to
-- 'INR'. Their earlier values were not backed up before 081 ran, so this
-- does NOT change any rows back. If needed, set a specific account by
-- hand:  UPDATE public.accounts SET default_currency = 'USD' WHERE id = '<id>';

ALTER TABLE public.accounts ALTER COLUMN default_currency SET DEFAULT 'USD';
ALTER TABLE public.deals    ALTER COLUMN currency         SET DEFAULT 'USD';
-- quotations, invoices and quotation_settings defaulted to INR before 081
-- as well, so they stay as they are.
