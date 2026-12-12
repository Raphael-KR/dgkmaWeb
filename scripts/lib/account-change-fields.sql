-- Used once by the installer or the upgrade, in its transaction. No history row is rewritten.
ALTER TABLE public.account_change_history
  ADD COLUMN operation text NOT NULL DEFAULT 'update',
  ADD COLUMN source text NOT NULL DEFAULT 'legacy',
  ADD COLUMN reason text,
  DROP CONSTRAINT IF EXISTS account_change_fields_check,
  ADD CONSTRAINT account_change_fields_check CHECK (
    cardinality(fields) > 0 AND array_position(fields, NULL) IS NULL AND NOT ('' = ANY(fields))
  ),
  ADD CONSTRAINT account_change_operation_check CHECK (operation IN ('insert','update','delete')),
  ADD CONSTRAINT account_change_source_check CHECK (
    source IN ('legacy','profile','kakao','registration','admin','review','cli','manual_sql','sql')
  ),
  ADD CONSTRAINT account_change_reason_check CHECK (
    (reason IS NULL AND source IN ('legacy','sql')) OR
    -- SQL_ASCII treats UTF-8 continuation bytes in Korean text as separate characters.
    -- Match whole bytes from the start for C0, DEL, C1, U+2028 and U+2029.
    (reason IS NOT NULL AND length(convert_to(reason, 'UTF8'), 'UTF8') BETWEEN 1 AND 200
      AND encode(convert_to(reason, 'UTF8'), 'hex') !~ '^(..)*([01].|7f|c2[89].|e280a[89])'
      AND encode(convert_to(reason, 'UTF8'), 'hex') !~ '^(20|c2a0|e19a80|e2808[0-9a]|e280af|e2819f|e38080|efbbbf)*$')
  );

CREATE OR REPLACE FUNCTION public.record_account_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  editor uuid := nullif(current_setting('dgkma.account_actor', true), '')::uuid;
  kind text := coalesce(nullif(current_setting('dgkma.account_actor_kind', true), ''), 'system');
  origin text := coalesce(nullif(current_setting('dgkma.account_source', true), ''), 'sql');
  why text := nullif(btrim(current_setting('dgkma.account_reason', true)), '');
  changed text[];
BEGIN
  -- Unannotated SQL still produces an event. Office corrections must identify their basis.
  -- The history constraint validates the text for every recorded operation.
  IF origin = 'legacy' OR (why IS NULL AND (origin <> 'sql' OR kind = 'admin')) THEN
    RAISE EXCEPTION 'Account audit requires a current source and a single-line reason of 1..200 characters';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN
    -- TRUNCATE does not fire DELETE triggers. Capture only the keys before the table is cleared.
    INSERT INTO public.account_change_history (member_id, actor_id, actor_kind, operation, source, reason, fields)
    SELECT u.id, editor, kind, 'delete', origin, why,
           ARRAY(SELECT key FROM jsonb_each(to_jsonb(u)) WHERE value <> 'null'::jsonb ORDER BY key)
    FROM public.users AS u;
    RETURN NULL;
  END IF;

  -- Key comparison includes new columns and the final effects of all BEFORE triggers.
  -- JSON values exist only during comparison, never in the event.
  SELECT array_agg(key ORDER BY key) INTO changed
  FROM jsonb_each(CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END) AS prev
  FULL JOIN jsonb_each(CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END) AS curr
    USING (key)
  WHERE prev.value IS DISTINCT FROM curr.value
    AND (TG_OP = 'UPDATE' OR coalesce(prev.value, curr.value) <> 'null'::jsonb);

  IF changed IS NOT NULL THEN
    INSERT INTO public.account_change_history (member_id, actor_id, actor_kind, operation, source, reason, fields)
    VALUES (CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END,
            editor, kind, lower(TG_OP), origin, why, changed);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER users_record_account_change AFTER INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.record_account_change();
CREATE OR REPLACE TRIGGER users_record_account_truncate BEFORE TRUNCATE ON public.users
  FOR EACH STATEMENT EXECUTE FUNCTION public.record_account_change();
