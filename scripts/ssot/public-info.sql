-- Structural step only. The deployment wrapper explicitly selects neondb.
DO $public_info$
DECLARE
  expected text := coalesce(nullif(current_setting('dgkma.public_info_target', true), ''), 'heliumdb');
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  IF expected NOT IN ('heliumdb','neondb') OR current_database() <> expected THEN
    RAISE EXCEPTION 'Expected %, connected to %', expected, current_database();
  END IF;
  IF to_regclass('public.association_profiles') IS NOT NULL OR
     to_regclass('public.association_benefits') IS NOT NULL THEN
    RAISE EXCEPTION 'Existing public information tables on %, compare catalog first', expected;
  END IF;

  CREATE TABLE public.association_profiles (
    observed_on date PRIMARY KEY,
    effective_from date,
    valid_through date,
    source_ref text NOT NULL CHECK (btrim(source_ref) <> ''),
    public_data jsonb NOT NULL CHECK (
      jsonb_typeof(public_data) = 'object' AND
      public_data ?& ARRAY['name','contact','account'] AND
      public_data - ARRAY['name','contact','account'] = '{}'::jsonb
    ),
    verified_at timestamptz,
    CHECK (valid_through >= coalesce(effective_from, observed_on)),
    EXCLUDE USING gist (
      daterange(coalesce(effective_from, observed_on), valid_through, '[]') WITH &&
    )
  );

  CREATE TABLE public.association_benefits (
    kind text NOT NULL CHECK (kind IN ('support','annual')),
    observed_on date NOT NULL,
    effective_from date,
    valid_through date,
    source_ref text NOT NULL CHECK (btrim(source_ref) <> ''),
    public_data jsonb NOT NULL CHECK (jsonb_typeof(public_data) = 'object'),
    verified_at timestamptz,
    PRIMARY KEY (kind, observed_on),
    CHECK (valid_through >= coalesce(effective_from, observed_on)),
    CHECK (kind <> 'annual' OR (
      valid_through IS NOT NULL AND
      extract(year FROM valid_through) = extract(year FROM coalesce(effective_from, observed_on))
    )),
    -- Separate scopes keep the constraint enforceable without installing btree_gist.
    EXCLUDE USING gist (
      daterange(coalesce(effective_from, observed_on), valid_through, '[]') WITH &&
    ) WHERE (kind = 'support'),
    EXCLUDE USING gist (
      daterange(coalesce(effective_from, observed_on), valid_through, '[]') WITH &&
    ) WHERE (kind = 'annual')
  );

  REVOKE ALL ON public.association_profiles, public.association_benefits FROM PUBLIC;
  IF expected = 'neondb' THEN
    GRANT SELECT ON public.association_profiles, public.association_benefits TO dgkma_backup;
    GRANT SELECT (observed_on,effective_from,valid_through,public_data,verified_at)
      ON public.association_profiles TO dgkma_read;
    GRANT SELECT (kind,observed_on,effective_from,valid_through,public_data,verified_at)
      ON public.association_benefits TO dgkma_read;
    GRANT SELECT (recorded_name,is_current_term) ON public.officer_presidents TO dgkma_read;

    IF EXISTS (
      SELECT FROM (VALUES ('public.association_profiles'), ('public.association_benefits')) AS t(rel)
      WHERE NOT has_table_privilege('dgkma_backup',rel,'SELECT')
         OR NOT has_column_privilege('dgkma_read',rel,'public_data','SELECT')
         OR has_column_privilege('dgkma_read',rel,'source_ref','SELECT')
         OR has_any_column_privilege('dgkma_dues',rel,'SELECT')
         OR has_any_column_privilege('dgkma_read',rel,'INSERT,UPDATE')
         OR has_table_privilege('dgkma_read',rel,'DELETE')
    ) THEN
      RAISE EXCEPTION 'Unexpected read or backup permissions on %', expected;
    END IF;
  END IF;
END
$public_info$;
