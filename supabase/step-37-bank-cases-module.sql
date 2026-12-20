-- Payscribe CRM - Step 37: Register the Bank Cases module.
-- Run this on its own, then run step-38. Postgres cannot use a new enum value
-- in the same transaction that adds it.

alter type public.crm_module add value if not exists 'Bank Cases';
