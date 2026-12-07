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

-- Require the roster position structure before installing its audit trigger.
SELECT regional_association_position FROM public.users LIMIT 0;

CREATE TABLE public.account_change_history (
  id serial PRIMARY KEY,
  member_id uuid NOT NULL,
  actor_id uuid,
  actor_kind text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fields text[] NOT NULL,
  CONSTRAINT account_change_actor_check CHECK (
    (actor_kind = 'system' AND actor_id IS NULL) OR
    (actor_kind = 'self' AND actor_id IS NOT NULL AND actor_id = member_id) OR
    (actor_kind = 'admin' AND actor_id IS NOT NULL)
  )
);
CREATE INDEX account_change_member_idx ON public.account_change_history (member_id, id);

\ir lib/account-change-fields.sql
CREATE TRIGGER users_record_account_change AFTER UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.record_account_change();

CREATE FUNCTION public.protect_account_change_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Account change history is append-only';
END;
$$;
CREATE TRIGGER account_change_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
  ON public.account_change_history FOR EACH STATEMENT
  EXECUTE FUNCTION public.protect_account_change_history();

\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
