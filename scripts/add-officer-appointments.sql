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

CREATE TABLE public.officer_appointments (
  id serial PRIMARY KEY,
  term integer NOT NULL,
  member_id uuid CONSTRAINT officer_appointments_member_fk REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_name text NOT NULL,
  position text NOT NULL,
  start_year integer,
  end_year integer,
  source_refs text[] NOT NULL,
  group_key text NOT NULL,
  group_title text NOT NULL,
  display_order integer NOT NULL,
  holds_office boolean NOT NULL DEFAULT true,
  is_current_term boolean NOT NULL DEFAULT false,
  subtitle text,
  photo text,
  admission_year integer,
  graduation_class integer,
  document_ids text[] NOT NULL DEFAULT '{}',
  CONSTRAINT officer_term_order_unique UNIQUE(term, display_order),
  CONSTRAINT officer_appointment_fields_check CHECK
    (term > 0 AND display_order > 0 AND btrim(recorded_name) <> '' AND btrim(position) <> ''
     AND btrim(group_key) <> '' AND btrim(group_title) <> '' AND cardinality(source_refs) > 0),
  CONSTRAINT officer_appointment_period_check CHECK
    ((start_year IS NULL OR start_year BETWEEN 1000 AND 9999)
     AND (end_year IS NULL OR end_year BETWEEN 1000 AND 9999) AND start_year <= end_year),
  CONSTRAINT officer_current_president_check CHECK (NOT is_current_term OR (holds_office AND position = '회장'))
);
CREATE INDEX officer_member_term_idx ON public.officer_appointments (member_id, term);
CREATE UNIQUE INDEX officer_one_current_term ON public.officer_appointments (is_current_term) WHERE is_current_term;

CREATE VIEW public.officer_term_roster AS
SELECT a.term, c.term AS current_term, a.display_order, a.group_key, a.group_title,
       a.recorded_name, a.position, a.holds_office, a.is_current_term,
       a.subtitle, a.photo, a.admission_year, a.graduation_class,
       a.start_year, a.end_year, a.document_ids
FROM public.officer_appointments a
JOIN public.officer_appointments c ON c.is_current_term AND a.term <= c.term;

CREATE VIEW public.officer_presidents AS
SELECT term, display_order, recorded_name, start_year, end_year, admission_year,
       graduation_class, document_ids, is_current_term
FROM public.officer_term_roster
WHERE holds_office AND position = '회장';

CREATE VIEW public.officer_member_history AS
SELECT a.member_id, a.term, c.term AS current_term, a.display_order, a.position, a.subtitle
FROM public.officer_appointments a
JOIN public.officer_appointments c ON c.is_current_term AND a.term <= c.term
WHERE a.holds_office AND a.member_id IS NOT NULL;

REVOKE ALL ON public.officer_appointments, public.officer_member_history FROM PUBLIC;

\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
