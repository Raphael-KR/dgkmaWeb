\set ON_ERROR_STOP on
\if :{?expected_database}
\else
  \set expected_database heliumdb
\endif
\if :{?apply}
\else
  \set apply false
\endif
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT current_database() = :'expected_database' AND current_database() IN ('heliumdb','neondb') AS correct_target \gset
\if :correct_target
\else
  \echo Unexpected target database
  SELECT 1 / 0;
\endif

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS regional_association_position text;
SELECT to_regclass('public.account_change_history') IS NOT NULL AS audit_installed \gset
\if :audit_installed
  \ir lib/account-change-fields.sql
\endif
\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
