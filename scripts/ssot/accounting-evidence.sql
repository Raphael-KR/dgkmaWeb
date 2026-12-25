-- One-time upgrade after accounting.sql. Run in a transaction on the development DB.
-- The annual journal supplies each direction. Validate the check after the first import.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Expected development database heliumdb';
  END IF;
END
$guard$;

ALTER TABLE public.accounting_entries
  ADD COLUMN entry_kind text,
  ADD CONSTRAINT accounting_entry_kind_check
    CHECK (entry_kind IS NOT NULL AND entry_kind IN ('수입','지출','통장이전')) NOT VALID;

-- The existing composite FK continues to protect histories of individual posting lines.
-- A transaction's evidence has no line number, including for a split receipt.
ALTER TABLE public.accounting_entry_history
  ALTER COLUMN line_no DROP NOT NULL,
  ADD CONSTRAINT accounting_history_transaction_fk FOREIGN KEY (transaction_id)
    REFERENCES public.accounting_transactions(id);

CREATE OR REPLACE FUNCTION public.protect_accounting_records() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  ref uuid;
  line integer;
  before_data jsonb;
  after_data jsonb;
BEGIN
  IF TG_OP <> 'UPDATE' OR TG_TABLE_NAME NOT IN ('accounting_transactions','accounting_entries') THEN
    RAISE EXCEPTION 'Historical accounting record cannot be changed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'accounting_transactions' THEN
    IF (to_jsonb(NEW) - 'evidence_file_ids') IS DISTINCT FROM (to_jsonb(OLD) - 'evidence_file_ids') THEN
      RAISE EXCEPTION 'Accounting transaction facts are immutable';
    END IF;
    ref := OLD.id;
    before_data := jsonb_build_object('evidence_file_ids', OLD.evidence_file_ids);
    after_data := jsonb_build_object('evidence_file_ids', NEW.evidence_file_ids);
  ELSE
    IF (NEW.transaction_id,NEW.line_no,NEW.source_row)
        IS DISTINCT FROM (OLD.transaction_id,OLD.line_no,OLD.source_row) THEN
      RAISE EXCEPTION 'Accounting entry identity is immutable';
    END IF;
    -- Only an initial direction backfill on an otherwise identical row is not a correction.
    IF OLD.entry_kind IS NULL AND NEW.entry_kind IS NOT NULL AND
       (to_jsonb(NEW) - 'entry_kind') = (to_jsonb(OLD) - 'entry_kind') THEN
      RETURN NEW;
    END IF;
    ref := OLD.transaction_id;
    line := OLD.line_no;
    before_data := to_jsonb(OLD) - ARRAY['transaction_id','line_no','source_row'];
    after_data := to_jsonb(NEW) - ARRAY['transaction_id','line_no','source_row'];
  END IF;
  INSERT INTO public.accounting_entry_history
    (transaction_id,line_no,actor,reason,before_values,after_values)
  VALUES (ref,line,
    nullif(btrim(current_setting('dgkma.accounting_actor',true)),''),
    nullif(btrim(current_setting('dgkma.accounting_reason',true)),''),
    before_data,after_data);
  RETURN NEW;
END
$fn$;
REVOKE EXECUTE ON FUNCTION public.protect_accounting_records() FROM PUBLIC;
