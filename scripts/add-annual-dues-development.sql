-- Annual dues eligibility, development only. The input data is applied separately.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\set workspace ''
\set deployment ''
\set development_host ''
\set development_db ''
\set development_user ''
\getenv workspace REPL_ID
\getenv deployment REPLIT_DEPLOYMENT
\getenv development_host PGHOST
\getenv development_db PGDATABASE
\getenv development_user PGUSER

BEGIN;
SET LOCAL lock_timeout = '8s';
SET LOCAL search_path = pg_temp, pg_catalog;
SELECT current_database() = 'heliumdb'
   AND current_database() = :'development_db' AND current_user = :'development_user'
   AND :'workspace' = 'dc5e5541-525b-4ad6-b914-2d2db70cb4a9'
   AND :'deployment' <> '1' AND :'development_host' <> '' AND :'HOST' = :'development_host'
   AND pg_typeof((SELECT id FROM public.users LIMIT 0)) = 'uuid'::regtype AS development_target
\gset
\if :development_target
\else
DO $$ BEGIN RAISE EXCEPTION 'Replit development database required'; END $$;
\endif

CREATE TABLE public.dues_rates (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year integer NOT NULL, role text NOT NULL, version integer NOT NULL CHECK (version > 0),
  effective_on date NOT NULL, monthly integer NOT NULL CHECK (monthly > 0),
  annual integer NOT NULL CHECK (annual > 0), source text NOT NULL CHECK (source <> ''),
  CHECK (year = extract(year FROM effective_on)),
  CHECK (role IN ('일반회원','이사','감사','총회의장','부회장','수석부회장','회장')),
  UNIQUE (year, role, version)
);

CREATE TABLE public.dues_source_reviews (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year integer NOT NULL CHECK (year BETWEEN 1900 AND 9999), reviewed_on date NOT NULL,
  data_through date NOT NULL CHECK (data_through <= reviewed_on),
  kind text NOT NULL CHECK (kind IN ('opening','roles','ledger','relink')),
  member_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  confirmed boolean NOT NULL, source text NOT NULL CHECK (source <> ''),
  CHECK ((kind <> 'ledger' OR member_id IS NULL) AND (kind <> 'relink' OR member_id IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (year, reviewed_on, kind, member_id)
);

CREATE TABLE public.dues_member_roles (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  year integer NOT NULL, role text NOT NULL,
  observed_on date NOT NULL, term_from date, term_to date,
  review_id integer NOT NULL REFERENCES public.dues_source_reviews(id) ON DELETE CASCADE,
  CHECK (year = extract(year FROM observed_on)),
  CHECK (role IN ('일반회원','명예회원','명예회장','이사','감사','총회의장','부회장','수석부회장','회장')),
  CHECK (term_from IS NULL OR term_from <= observed_on),
  CHECK (term_to IS NULL OR (term_from IS NOT NULL AND term_to >= term_from)),
  UNIQUE (member_id, year, role, observed_on)
);

CREATE FUNCTION public.check_dues_role_period() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $body$
BEGIN
  PERFORM 1 FROM public.users WHERE id = NEW.member_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.dues_source_reviews
    WHERE id=NEW.review_id AND year=NEW.year AND confirmed AND kind IN ('roles','opening')
      AND (member_id IS NULL OR member_id=NEW.member_id)) THEN
    RAISE EXCEPTION 'Role has no matching source review for year %', NEW.year;
  END IF;
  IF NEW.term_from IS NOT NULL AND EXISTS (SELECT 1 FROM public.dues_member_roles d
    WHERE d.id<>NEW.id AND d.member_id=NEW.member_id AND d.role=NEW.role AND d.year=NEW.year
      AND d.term_from IS NOT NULL AND daterange(d.term_from,d.term_to,'[]') && daterange(NEW.term_from,NEW.term_to,'[]')) THEN
    RAISE EXCEPTION 'Overlapping confirmed office terms for year %', NEW.year;
  END IF;
  RETURN NEW;
END $body$;
CREATE TRIGGER dues_role_period BEFORE INSERT OR UPDATE ON public.dues_member_roles
  FOR EACH ROW EXECUTE FUNCTION public.check_dues_role_period();

CREATE TABLE public.dues_decisions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  as_of date NOT NULL, kind text NOT NULL CHECK (kind IN ('opening','month-end')),
  eligible boolean NOT NULL, reason text NOT NULL, paid integer CHECK (paid >= 0),
  payment_count integer NOT NULL CHECK (payment_count >= 0),
  rate_id integer REFERENCES public.dues_rates(id),
  member_review_id integer REFERENCES public.dues_source_reviews(id) ON DELETE CASCADE,
  ledger_review_id integer NOT NULL REFERENCES public.dues_source_reviews(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0), is_current boolean NOT NULL DEFAULT true,
  previous_id integer REFERENCES public.dues_decisions(id) ON DELETE CASCADE,
  correction_reason text,
  CHECK (kind <> 'month-end' OR as_of = (date_trunc('month',as_of) + interval '1 month - 1 day')::date),
  CHECK ((eligible AND reason IN ('annual-paid','monthly-paid','grace-period')) OR
         (NOT eligible AND reason IN ('inactive','honorary-member','insufficient-payment'))),
  CHECK ((version=1 AND previous_id IS NULL) OR
         (version>1 AND previous_id IS NOT NULL AND nullif(trim(correction_reason),'') IS NOT NULL)),
  UNIQUE (member_id,as_of,kind,version)
);
CREATE UNIQUE INDEX dues_current_decision ON public.dues_decisions(member_id,as_of,kind) WHERE is_current;

CREATE FUNCTION public.clear_withdrawn_dues_evidence() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $body$
BEGIN
  DELETE FROM public.dues_decisions WHERE member_id=NEW.id;
  DELETE FROM public.dues_member_roles WHERE member_id=NEW.id;
  DELETE FROM public.dues_source_reviews WHERE member_id=NEW.id;
  RETURN NEW;
END $body$;
CREATE TRIGGER clear_withdrawn_dues_evidence AFTER UPDATE OF alumni_status ON public.users
  FOR EACH ROW WHEN (OLD.alumni_status IS DISTINCT FROM NEW.alumni_status AND NEW.alumni_status='동문회 탈퇴자')
  EXECUTE FUNCTION public.clear_withdrawn_dues_evidence();
COMMIT;
