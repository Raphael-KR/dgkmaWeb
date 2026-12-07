\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '8s';
SELECT current_database() = :'expected_database'
   AND current_database() IN ('heliumdb', 'neondb') AS expected_target
\gset
\if :expected_target
ALTER TABLE public.dues_source_reviews
  ADD COLUMN IF NOT EXISTS data_through_time time(0) without time zone;
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected dues review database'; END $$;
\endif
COMMIT;
