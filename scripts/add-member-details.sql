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
SELECT current_database() AS database,
       current_database() = :'expected_database'
         AND current_database() IN ('heliumdb', 'neondb') AS target_ok
\gset
\echo Target :database
\if :target_ok
\else
  \echo Expected database :expected_database does not match
  SELECT 1 / 0;
\endif

ALTER TABLE public.users
  ADD COLUMN birth_date date,
  ADD COLUMN residence_address text,
  ADD COLUMN member_details_confirmed_at timestamptz,
  ADD COLUMN member_details_version text,
  ADD COLUMN admission_record jsonb,
  ADD CONSTRAINT users_member_details_check
    CHECK (num_nonnulls(birth_date, residence_address, member_details_confirmed_at, member_details_version) IN (0,4)
      AND (residence_address IS NULL OR char_length(btrim(residence_address)) BETWEEN 3 AND 300)),
  ADD CONSTRAINT users_admission_record_check
    CHECK ((admission_record IS NULL OR (
      jsonb_typeof(admission_record) = 'object'
      AND jsonb_typeof(admission_record->'applicationVersion') = 'string'
      AND jsonb_typeof(admission_record->'consentVersion') = 'string'
      AND ((admission_record->>'method' = 'existing_member'
        AND jsonb_typeof(admission_record->'detailsConfirmedAt') = 'string')
        OR (admission_record->>'method' IN ('automatic','administrator')
          AND jsonb_typeof(admission_record->'submittedAt') = 'string'
          AND jsonb_typeof(admission_record->'confirmedAt') = 'string'))
    )) IS TRUE);

CREATE FUNCTION public.clear_ended_member_details() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.birth_date := NULL;
  NEW.residence_address := NULL;
  NEW.activity_region := NULL;
  NEW.member_details_confirmed_at := NULL;
  NEW.member_details_version := NULL;
  NEW.admission_record := NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_clear_ended_member_details
BEFORE UPDATE OF alumni_status ON public.users
FOR EACH ROW
WHEN (OLD.alumni_status IS DISTINCT FROM NEW.alumni_status
  AND NEW.alumni_status IN ('동문회 탈퇴자','사망'))
EXECUTE FUNCTION public.clear_ended_member_details();

\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
