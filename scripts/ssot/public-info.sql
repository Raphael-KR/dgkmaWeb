-- Apply inside the caller's DDL transaction. Never run on a deployment.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Expected the development database';
  END IF;
END
$guard$;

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
