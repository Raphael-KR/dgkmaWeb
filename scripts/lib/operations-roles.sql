-- One-time permissions only. The operator checks the database and existing
-- objects first and runs the entire file inside a single transaction.
CREATE ROLE dgkma_read NOLOGIN NOINHERIT;
CREATE ROLE dgkma_dues NOLOGIN NOINHERIT;
CREATE ROLE dgkma_backup NOLOGIN NOINHERIT;
ALTER ROLE dgkma_read SET default_transaction_read_only = on;
ALTER ROLE dgkma_backup SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO dgkma_read, dgkma_dues, dgkma_backup;

GRANT SELECT (id, generation, department, alumni_name, alumni_mobile)
  ON public.users TO dgkma_read;
GRANT SELECT (id, alumni_status, membership_history)
  ON public.users TO dgkma_read, dgkma_dues;
GRANT SELECT ON public.dues_receipts, public.payments, public.dues_source_reviews
  TO dgkma_read, dgkma_dues;
GRANT INSERT (id, received_on, bank_amount, amount, unallocated_year, source_rows),
      UPDATE (amount, unallocated_year, source_rows)
  ON public.dues_receipts TO dgkma_dues;
GRANT INSERT (dues_receipt_id, dues_allocation_key, user_id, year, amount, type, status),
      UPDATE (user_id, year, amount), DELETE
  ON public.payments TO dgkma_dues;
GRANT USAGE ON SEQUENCE public.payments_id_seq TO dgkma_dues;
GRANT INSERT (year, reviewed_on, data_through, data_through_time, kind, member_id, confirmed, source),
      UPDATE (data_through, data_through_time, confirmed, source)
  ON public.dues_source_reviews TO dgkma_dues;

-- Keep the withdrawal lock order without granting membership writes.
CREATE FUNCTION public.lock_dues_promotion() RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF session_user <> 'dgkma_dues' THEN
    RAISE insufficient_privilege;
  END IF;
  LOCK TABLE public.users, public.dues_source_reviews, public.dues_member_roles,
    public.dues_rates, public.dues_receipts, public.payments IN SHARE ROW EXCLUSIVE MODE;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_dues_promotion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_dues_promotion() TO dgkma_dues;

-- Session and OAuth state are intentionally excluded from this grant.
GRANT SELECT ON public.account_change_history, public.alumni_database,
  public.alumni_name_aliases, public.categories, public.comments, public.dues_decisions,
  public.dues_member_roles, public.dues_rates, public.dues_receipts,
  public.dues_source_reviews, public.event_parse_rate_limits, public.kakao_identity_terminations,
  public.officer_appointments, public.payments, public.pending_registrations, public.posts,
  public.source_collection_rules, public.users TO dgkma_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO dgkma_backup;
