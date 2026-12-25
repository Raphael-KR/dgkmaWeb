-- Apply once, separately from data. Only the reviewed production wrapper selects neondb.
DO $notice$
DECLARE
  expected constant text := 'heliumdb';
BEGIN
  IF current_database() <> expected OR expected NOT IN ('heliumdb','neondb') THEN
    RAISE EXCEPTION 'Unexpected notice database';
  END IF;
  PERFORM set_config('lock_timeout','5s',true);
  LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
  IF to_regclass('public.dues_notice_terms') IS NULL THEN
    CREATE TABLE public.dues_notice_terms (
      year integer NOT NULL CHECK (year BETWEEN 1900 AND 9999),
      member_id uuid NOT NULL REFERENCES public.users(id),
      valid_from date NOT NULL,
      valid_until date NOT NULL,
      dues_category text NOT NULL CHECK (dues_category IN (
        '일반', '이사', '부회장', '감사', '총회의장', '회장', '수석부회장'
      )),
      payment_method text NOT NULL CHECK (payment_method IN ('일시납', '월납', '월납·외래교수회')),
      monthly_amount integer CHECK (monthly_amount > 0),
      annual_fixed_amount integer CHECK (annual_fixed_amount > 0),
      basis text CHECK (btrim(basis) <> ''),
      source_ref text NOT NULL CHECK (btrim(source_ref) <> ''),
      PRIMARY KEY (year, member_id, valid_from),
      CHECK (valid_from <= valid_until
        AND extract(year FROM valid_from) = year AND extract(year FROM valid_until) = year),
      CHECK (payment_method = '일시납' OR monthly_amount IS NOT NULL OR annual_fixed_amount IS NOT NULL)
    );
  ELSIF expected = 'heliumdb' AND EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.dues_notice_terms')
      AND conname='dues_notice_terms_pkey' AND pg_get_constraintdef(oid)='PRIMARY KEY (year, member_id)'
  ) THEN
    ALTER TABLE public.dues_notice_terms DROP CONSTRAINT dues_notice_terms_pkey,
      ADD PRIMARY KEY (year,member_id,valid_from);
  ELSE
    RAISE EXCEPTION 'Existing terms require catalog review';
  END IF;
  ALTER TABLE public.dues_notice_terms ADD COLUMN withdrawn_on date;

  CREATE FUNCTION public.guard_notice_term() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
  AS $guard$
  BEGIN
    IF TG_OP='UPDATE' THEN
      IF (to_jsonb(OLD) - 'valid_until' - 'withdrawn_on') IS DISTINCT FROM
         (to_jsonb(NEW) - 'valid_until' - 'withdrawn_on')
        OR NEW.valid_until > OLD.valid_until OR
        (OLD.withdrawn_on IS NOT NULL AND NEW.withdrawn_on IS DISTINCT FROM OLD.withdrawn_on) THEN
        RAISE EXCEPTION 'Notice history is immutable';
      END IF;
      RETURN NEW;
    END IF;
    IF current_setting('transaction_isolation') <> 'read committed' OR NEW.withdrawn_on IS NOT NULL THEN
      RAISE EXCEPTION 'Expected a current notice transaction';
    END IF;
    -- Serialize inserts for a single member, including the first agreement and concurrent withdrawal.
    PERFORM 1 FROM public.users WHERE id=NEW.member_id
      AND alumni_status NOT IN ('동문회 탈퇴자','사망') FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable member'; END IF;
    IF EXISTS (SELECT 1 FROM public.dues_notice_terms t
      WHERE t.year=NEW.year AND t.member_id=NEW.member_id AND t.valid_from<=NEW.valid_until
        AND t.valid_until>=NEW.valid_from AND (t.withdrawn_on IS NULL OR t.withdrawn_on>NEW.valid_from)) THEN
      RAISE EXCEPTION 'Overlapping notice terms';
    END IF;
    IF (SELECT count(DISTINCT role) FROM public.dues_rates
      WHERE year=NEW.year AND effective_on<=NEW.valid_from AND annual>0
        AND role IN ('일반회원','이사','부회장','감사','총회의장','회장','수석부회장')) <> 7 THEN
      RAISE EXCEPTION 'Annual rates incomplete';
    END IF;
    RETURN NEW;
  END
  $guard$;
  REVOKE ALL ON FUNCTION public.guard_notice_term() FROM PUBLIC;
  CREATE TRIGGER guard_notice_term BEFORE INSERT OR UPDATE ON public.dues_notice_terms
    FOR EACH ROW EXECUTE FUNCTION public.guard_notice_term();

  CREATE FUNCTION public.stop_notice_terms() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
  AS $stop$
  DECLARE stopped date := (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  BEGIN
    UPDATE public.dues_notice_terms SET withdrawn_on=stopped
      WHERE member_id=NEW.id AND valid_until>=stopped AND withdrawn_on IS NULL;
    RETURN NEW;
  END
  $stop$;
  REVOKE ALL ON FUNCTION public.stop_notice_terms() FROM PUBLIC;
  CREATE TRIGGER stop_notice_terms AFTER UPDATE OF alumni_status ON public.users
    FOR EACH ROW WHEN (OLD.alumni_status IS DISTINCT FROM NEW.alumni_status
      AND NEW.alumni_status IN ('동문회 탈퇴자','사망')) EXECUTE FUNCTION public.stop_notice_terms();

  REVOKE ALL ON public.dues_notice_terms FROM PUBLIC,dgkma_dues,dgkma_backup,dgkma_read;
  GRANT SELECT ON public.dues_notice_terms TO dgkma_backup,dgkma_dues;
  GRANT SELECT (year,member_id,valid_from,valid_until,dues_category,payment_method,
    monthly_amount,annual_fixed_amount,withdrawn_on) ON public.dues_notice_terms TO dgkma_read;
  GRANT INSERT (year,member_id,valid_from,valid_until,dues_category,payment_method,
    monthly_amount,annual_fixed_amount,basis,source_ref), UPDATE (valid_until)
    ON public.dues_notice_terms TO dgkma_dues;
  GRANT SELECT (year,role,annual,effective_on,version) ON public.dues_rates TO dgkma_dues;
END
$notice$;
