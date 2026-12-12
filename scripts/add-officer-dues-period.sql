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
SELECT current_database() AS actual_database,
       current_database() = :'expected_database' AND current_database() IN ('heliumdb', 'neondb') AS correct_target
\gset
\if :correct_target
\else
  \echo Expected :expected_database but connected to :actual_database
  DO $$ BEGIN RAISE EXCEPTION 'Unexpected database %', current_database(); END $$;
\endif

ALTER TABLE public.officer_appointments
  ADD COLUMN dues_from date,
  ADD COLUMN dues_through date,
  ADD CONSTRAINT officer_dues_period_check CHECK (
    dues_from <= dues_through
    AND extract(year FROM dues_from) BETWEEN start_year AND end_year
    AND extract(year FROM dues_through) BETWEEN start_year AND end_year
  );

SELECT current_database() AS target, count(*) AS appointments,
       count(dues_from) AS dated_starts, count(dues_through) AS dated_ends
FROM public.officer_appointments;

\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
