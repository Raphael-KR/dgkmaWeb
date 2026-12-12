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

-- Keep the immutable rows, their IDs and timestamps. Only upgrade the original installation.
LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.account_change_history IN SHARE ROW EXCLUSIVE MODE;
SELECT count(*) AS before_users FROM public.users \gset
SELECT count(*) AS before_entries,
       md5(coalesce(string_agg(jsonb_build_array(id,member_id,actor_id,actor_kind,changed_at,fields)::text, ',' ORDER BY id),'')) AS original_hash
FROM public.account_change_history \gset
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.account_change_history'::regclass
    AND tgname = 'account_change_append_only' AND tgenabled IN ('O','A')
    AND tgfoid = 'public.protect_account_change_history()'::regprocedure)
    OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.users'::regclass
    AND tgname = 'users_record_account_change' AND tgenabled IN ('O','A')
    AND tgfoid = 'public.record_account_change()'::regprocedure) THEN
    RAISE EXCEPTION 'Expected active account audit and preservation triggers before upgrade';
  END IF;
END $$;
\ir lib/account-change-fields.sql

SELECT current_database(), :before_users AS members, :before_entries AS original_entries,
       (SELECT count(*) FROM public.account_change_history
        WHERE operation='update' AND source='legacy' AND reason IS NULL) AS preserved_entries;
SELECT count(*) = :before_entries AND count(*) FILTER
       (WHERE operation='update' AND source='legacy' AND reason IS NULL) = :before_entries
       AND md5(coalesce(string_agg(jsonb_build_array(id,member_id,actor_id,actor_kind,changed_at,fields)::text, ',' ORDER BY id),'')) = :'original_hash'
       AND (SELECT count(*) FROM public.users) = :before_users AS preserved
FROM public.account_change_history \gset
\if :preserved
\else
  \echo Account history preservation mismatch
  SELECT 1 / 0;
\endif
\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
