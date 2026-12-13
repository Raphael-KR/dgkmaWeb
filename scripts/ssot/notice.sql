-- Apply once inside the caller's separate DDL transaction.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Expected the development database';
  END IF;
END
$guard$;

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
  -- The annual source has exactly one agreement per member; disallow replacing its history.
  PRIMARY KEY (year, member_id),
  CHECK (valid_from <= valid_until
    AND extract(year FROM valid_from) = year AND extract(year FROM valid_until) = year),
  CHECK (payment_method = '일시납' OR monthly_amount IS NOT NULL OR annual_fixed_amount IS NOT NULL)
);
