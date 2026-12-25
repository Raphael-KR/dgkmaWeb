-- Run once, in the caller's transaction, before the separate development import.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb'
    OR to_regclass('public.accounting_entries') IS NULL
    OR to_regclass('public.accounting_office_notes') IS NOT NULL
    OR to_regrole('dgkma_accounting_office') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected office import target';
  END IF;
END
$guard$;

CREATE ROLE dgkma_accounting_office NOLOGIN NOINHERIT NOSUPERUSER
  NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE TABLE public.accounting_office_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.accounting_transactions(id),
  line_no integer CHECK (line_no > 0),
  description text,
  memo text,
  imported_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  imported_by name NOT NULL DEFAULT session_user,
  CHECK (coalesce(description, '') <> '' OR coalesce(memo, '') <> ''),
  FOREIGN KEY (transaction_id, line_no) REFERENCES public.accounting_entries(transaction_id, line_no),
  UNIQUE NULLS NOT DISTINCT (transaction_id, line_no)
);

REVOKE ALL ON public.accounting_office_notes FROM PUBLIC, dgkma_read, dgkma_dues, dgkma_backup;
GRANT USAGE ON SCHEMA public TO dgkma_accounting_office;
GRANT SELECT, INSERT (transaction_id, line_no, description, memo)
  ON public.accounting_office_notes TO dgkma_accounting_office;

-- Abort before any import if default privileges would expose the new relation.
DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c, LATERAL aclexplode(c.relacl) p
    WHERE c.oid = 'public.accounting_office_notes'::regclass
      AND p.grantee NOT IN (c.relowner, 'dgkma_accounting_office'::regrole)
  ) THEN
    RAISE EXCEPTION 'Unexpected grants on office notes';
  END IF;
END
$guard$;
