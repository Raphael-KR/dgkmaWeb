-- Development only. Run once in a transaction after the legacy and office imports.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb'
     OR to_regclass('public.accounting_office_notes') IS NULL
     OR to_regclass('public.accounting_postings') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected development posting target';
  END IF;
END
$guard$;

-- A bank transaction entered directly has no fictitious sheet coordinates.
ALTER TABLE public.accounting_transactions
  ALTER COLUMN source_sheet_id DROP NOT NULL,
  ALTER COLUMN source_row DROP NOT NULL,
  ADD CONSTRAINT accounting_source_pair CHECK (
    (source_sheet_id IS NULL) = (source_row IS NULL)
    AND (source_row IS NOT NULL OR occurred_time IS NOT NULL)
  );
ALTER TABLE public.accounting_entries
  ALTER COLUMN source_row DROP NOT NULL,
  ADD COLUMN pending_code text CHECK (pending_code IN
    ('category','purpose','evidence','refund','allocation','year','counterparty')),
  ADD COLUMN refund_transaction_id uuid,
  ADD COLUMN refund_line_no integer,
  ADD CONSTRAINT accounting_refund_origin FOREIGN KEY (refund_transaction_id,refund_line_no)
    REFERENCES public.accounting_entries(transaction_id,line_no) MATCH FULL,
  ADD CONSTRAINT accounting_refund_direction CHECK (
    refund_transaction_id IS NULL OR
    (refund_transaction_id <> transaction_id AND entry_kind='지출' AND amount > 0)
  );
CREATE INDEX accounting_refunds_by_origin ON public.accounting_entries
  (refund_transaction_id,refund_line_no) WHERE refund_transaction_id IS NOT NULL;

-- A single request may append several bank transactions atomically.
-- No text from the private journal is copied to these snapshots.
CREATE TABLE public.accounting_postings (
  request_id uuid NOT NULL,
  transaction_id uuid NOT NULL REFERENCES public.accounting_transactions(id),
  revision integer NOT NULL CHECK (revision > 0),
  input_digest text NOT NULL CHECK (input_digest ~ '^[0-9a-f]{64}$'),
  channel text NOT NULL CHECK (channel IN ('manual','scheduled')),
  operation text NOT NULL CHECK (operation IN ('post','correct')),
  actor text NOT NULL CHECK (btrim(actor) <> ''),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  recorded_by name NOT NULL DEFAULT session_user,
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  before_values jsonb CHECK (jsonb_typeof(before_values) = 'object'),
  after_values jsonb NOT NULL CHECK (jsonb_typeof(after_values) = 'object'),
  PRIMARY KEY(request_id,transaction_id),
  UNIQUE(transaction_id,revision),
  CHECK ((operation='post') = (before_values IS NULL))
);
CREATE TRIGGER accounting_postings_immutable BEFORE UPDATE OR DELETE ON public.accounting_postings
  FOR EACH ROW EXECUTE FUNCTION public.protect_accounting_records();
REVOKE ALL ON public.accounting_postings FROM PUBLIC, dgkma_read, dgkma_dues, dgkma_backup, dgkma_accounting_office;

-- Re-evaluate both the origin and its refunds after the complete split was posted.
CREATE OR REPLACE FUNCTION public.check_accounting_refunds() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  target_id uuid;
  target_line integer;
BEGIN
  IF TG_TABLE_NAME = 'accounting_transactions' THEN
    target_id := NEW.id;
  ELSE
    target_id := NEW.transaction_id;
    target_line := NEW.line_no;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounting_entries r
    JOIN public.accounting_entries expense
      ON (expense.transaction_id,expense.line_no)=(r.refund_transaction_id,r.refund_line_no)
    JOIN public.accounting_transactions origin ON origin.id=expense.transaction_id
    JOIN public.accounting_transactions refund ON refund.id=r.transaction_id
    LEFT JOIN LATERAL (
      SELECT p.channel, p.after_values->'entries'->(r.line_no-1) AS item
      FROM public.accounting_postings p WHERE p.transaction_id=r.transaction_id
      ORDER BY p.revision DESC LIMIT 1
    ) latest ON refund.bank_alias <> origin.bank_alias
    WHERE ((r.transaction_id=target_id AND r.line_no=target_line)
       OR (expense.transaction_id=target_id AND (target_line IS NULL OR expense.line_no=target_line)))
    AND (expense.entry_kind <> '지출' OR expense.amount >= 0
      OR (SELECT sum(all_r.amount) FROM public.accounting_entries all_r
          WHERE (all_r.refund_transaction_id,all_r.refund_line_no) =
                (expense.transaction_id,expense.line_no)) > -expense.amount
      OR ((refund.occurred_on,refund.occurred_time) >= (origin.occurred_on,origin.occurred_time)) IS NOT TRUE
      OR (refund.bank_alias <> origin.bank_alias AND (
        origin.amount >= 0 OR refund.amount <= 0
        OR latest.channel IS DISTINCT FROM 'manual'
        OR latest.item->'line' IS DISTINCT FROM to_jsonb(r.line_no)
        OR latest.item->'amount' IS DISTINCT FROM to_jsonb(r.amount)
        OR latest.item->'refundOf' IS DISTINCT FROM
           jsonb_build_object('transactionId',expense.transaction_id,'line',expense.line_no)
        OR latest.item->'evidence' IS DISTINCT FROM to_jsonb(r.evidence_file_ids)
        OR NOT (r.evidence_file_ids && (origin.evidence_file_ids || expense.evidence_file_ids))
      )))
  ) THEN RAISE EXCEPTION 'Refund origin or total mismatch'; END IF;
  RETURN NULL;
END
$fn$;
REVOKE EXECUTE ON FUNCTION public.check_accounting_refunds() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER accounting_refund_evidence AFTER UPDATE OF evidence_file_ids
  ON public.accounting_transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.evidence_file_ids IS DISTINCT FROM NEW.evidence_file_ids)
  EXECUTE FUNCTION public.check_accounting_refunds();
CREATE CONSTRAINT TRIGGER accounting_refunds_balanced AFTER INSERT OR UPDATE
  ON public.accounting_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_accounting_refunds();
