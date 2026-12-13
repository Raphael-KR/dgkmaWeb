-- Development only. The caller owns the DDL transaction.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Expected heliumdb for accounting trial';
  END IF;
END
$guard$;

CREATE TABLE public.accounting_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_alias text NOT NULL CHECK (btrim(bank_alias) <> ''),
  bank_reference text CHECK (btrim(bank_reference) <> ''),
  occurred_on date NOT NULL CHECK (isfinite(occurred_on)),
  occurred_time time(0) CHECK (occurred_time < time '24:00'),
  amount bigint NOT NULL CHECK (amount <> 0),
  balance bigint NOT NULL,
  source_sheet_id bigint NOT NULL CHECK (source_sheet_id >= 0),
  source_row integer NOT NULL CHECK (source_row >= 3),
  evidence_file_ids text[] NOT NULL DEFAULT '{}' CHECK (
    array_position(evidence_file_ids,NULL) IS NULL AND NOT ('' = ANY(evidence_file_ids))
  ),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (bank_alias, bank_reference)
);

-- Repeated timestamps/amounts need review. A physical row number is never a key.
CREATE INDEX accounting_transactions_lookup ON public.accounting_transactions
  (occurred_on,bank_alias,occurred_time,amount,balance);
CREATE UNIQUE INDEX accounting_transactions_without_reference ON public.accounting_transactions
  (bank_alias,occurred_on,occurred_time,amount,balance) NULLS NOT DISTINCT
  WHERE bank_reference IS NULL;

CREATE TABLE public.accounting_entries (
  transaction_id uuid NOT NULL REFERENCES public.accounting_transactions(id),
  line_no integer NOT NULL CHECK (line_no > 0),
  source_row integer NOT NULL CHECK (source_row >= 3),
  amount bigint NOT NULL CHECK (amount <> 0),
  category text CHECK (btrim(category) <> ''),
  dues_year integer CHECK (dues_year BETWEEN 1900 AND 9999),
  evidence_file_ids text[] NOT NULL DEFAULT '{}' CHECK (
    array_position(evidence_file_ids,NULL) IS NULL AND NOT ('' = ANY(evidence_file_ids))
  ),
  PRIMARY KEY (transaction_id,line_no),
  CHECK (dues_year IS NULL OR (category IS NOT DISTINCT FROM '회비수입' AND amount > 0))
);

CREATE TABLE public.accounting_receipt_links (
  transaction_id uuid PRIMARY KEY REFERENCES public.accounting_transactions(id),
  receipt_id uuid NOT NULL UNIQUE REFERENCES public.dues_receipts(id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.accounting_entry_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL,
  line_no integer NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  recorded_by name NOT NULL DEFAULT current_user,
  actor text NOT NULL CHECK (btrim(actor) <> ''),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  before_values jsonb NOT NULL CHECK (jsonb_typeof(before_values) = 'object'),
  after_values jsonb NOT NULL CHECK (jsonb_typeof(after_values) = 'object'),
  FOREIGN KEY (transaction_id,line_no) REFERENCES public.accounting_entries(transaction_id,line_no),
  CHECK (before_values <> after_values)
);

CREATE INDEX accounting_entry_history_by_entry ON public.accounting_entry_history
  (transaction_id,line_no,changed_at);

CREATE FUNCTION public.protect_accounting_records() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF TG_TABLE_NAME <> 'accounting_entries' OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'Historical accounting record cannot be changed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  IF (NEW.transaction_id,NEW.line_no,NEW.source_row)
      IS DISTINCT FROM (OLD.transaction_id,OLD.line_no,OLD.source_row) THEN
    RAISE EXCEPTION 'Accounting entry identity is immutable';
  END IF;
  INSERT INTO public.accounting_entry_history
    (transaction_id,line_no,actor,reason,before_values,after_values)
  VALUES (OLD.transaction_id,OLD.line_no,
    nullif(btrim(current_setting('dgkma.accounting_actor',true)),''),
    nullif(btrim(current_setting('dgkma.accounting_reason',true)),''),
    to_jsonb(OLD) - ARRAY['transaction_id','line_no','source_row'],
    to_jsonb(NEW) - ARRAY['transaction_id','line_no','source_row']);
  RETURN NEW;
END
$fn$;

CREATE TRIGGER accounting_transactions_immutable BEFORE UPDATE OR DELETE
  ON public.accounting_transactions FOR EACH ROW EXECUTE FUNCTION public.protect_accounting_records();
CREATE TRIGGER accounting_entries_audit BEFORE UPDATE OR DELETE
  ON public.accounting_entries FOR EACH ROW EXECUTE FUNCTION public.protect_accounting_records();
CREATE TRIGGER accounting_entry_history_immutable BEFORE UPDATE OR DELETE
  ON public.accounting_entry_history FOR EACH ROW EXECUTE FUNCTION public.protect_accounting_records();
CREATE TRIGGER accounting_receipt_links_immutable BEFORE UPDATE
  ON public.accounting_receipt_links FOR EACH ROW EXECUTE FUNCTION public.protect_accounting_records();

-- No trigger on the live dues tables. Recheck a previously linked receipt
-- during reconciliation, without changing how the existing writer operates.
CREATE FUNCTION public.check_accounting_totals() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  tx uuid;
  gross bigint;
  posted date;
  parts numeric;
  fees numeric;
  unresolved bigint;
  linked_receipt uuid;
BEGIN
  IF TG_TABLE_NAME = 'accounting_transactions' THEN tx := NEW.id;
  ELSE tx := NEW.transaction_id; END IF;
  SELECT amount,occurred_on INTO STRICT gross,posted FROM public.accounting_transactions WHERE id=tx;
  SELECT sum(amount),sum(amount) FILTER (WHERE category='회비수입'),
         count(*) FILTER (WHERE category='회비수입' AND dues_year IS NULL)
  INTO parts,fees,unresolved FROM public.accounting_entries WHERE transaction_id=tx;
  IF gross IS DISTINCT FROM parts THEN
    RAISE EXCEPTION 'Accounting entry total mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounting_receipt_links l JOIN public.dues_receipts r ON r.id=l.receipt_id
    WHERE l.transaction_id=tx AND
      (r.bank_amount <> gross OR r.amount IS DISTINCT FROM fees OR unresolved <> 0 OR r.received_on <> posted)
  ) THEN RAISE EXCEPTION 'Receipt mismatch'; END IF;
  SELECT receipt_id INTO linked_receipt FROM public.accounting_receipt_links
    WHERE transaction_id=tx;
  IF linked_receipt IS NOT NULL AND EXISTS (
    SELECT 1 FROM (
      SELECT e.dues_year AS y, e.amount AS delta
        FROM public.accounting_entries e
        WHERE e.transaction_id=tx AND e.category='회비수입'
      UNION ALL
      SELECT p.year, -p.amount::bigint FROM public.payments p
        WHERE p.dues_receipt_id=linked_receipt
      UNION ALL
      SELECT r.unallocated_year, -r.amount::bigint FROM public.dues_receipts r
        WHERE r.id=linked_receipt AND r.unallocated_year IS NOT NULL
    ) ledger GROUP BY y HAVING sum(delta) <> 0
  ) THEN RAISE EXCEPTION 'Receipt allocation year mismatch'; END IF;
  RETURN NULL;
END
$fn$;

CREATE CONSTRAINT TRIGGER accounting_transaction_balanced AFTER INSERT
  ON public.accounting_transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_accounting_totals();
CREATE CONSTRAINT TRIGGER accounting_entry_balanced AFTER INSERT OR UPDATE
  ON public.accounting_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_accounting_totals();
CREATE CONSTRAINT TRIGGER accounting_receipt_balanced AFTER INSERT
  ON public.accounting_receipt_links DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_accounting_totals();
