-- Run only after checking the target database, counts and missing view.
-- A single statement works in both a transaction preview and the production console.
DO $access$
DECLARE
  n bigint;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  IF current_database() NOT IN ('heliumdb','neondb')
    OR to_regclass('public.dues_assessment_members') IS NOT NULL
    OR has_column_privilege('dgkma_read','public.users','alumni_memo','SELECT')
    OR has_table_privilege('dgkma_read','public.users','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected target, existing view or reader privileges';
  END IF;
  SELECT count(*) INTO n FROM public.users;
  IF n = 0 THEN RAISE EXCEPTION 'Empty roster'; END IF;
  CREATE VIEW public.dues_assessment_members WITH (security_barrier=true) AS
    SELECT u.id, u.admission_date, u.graduation_date, u.created_at, u.joined_at,
           u.alumni_status, u.membership_history,
           CASE WHEN u.alumni_status='사망' THEN substring(u.alumni_memo FROM
        '(?:^|[;|[:space:]])(?:본인[[:space:]]*)?(?:사망|별세)(?:일자|일)?[[:space:]]*[:：][[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2})(?:$|[^0-9])') END AS deceased_on
      FROM public.users u;
  REVOKE ALL ON public.dues_assessment_members FROM PUBLIC;
  GRANT SELECT ON public.dues_assessment_members TO dgkma_read, dgkma_backup;
  GRANT SELECT (term,is_current_term,member_id,position,start_year,end_year,
                dues_from,dues_through,display_order,holds_office)
    ON public.officer_appointments TO dgkma_read;
  GRANT SELECT (term,start_year,end_year) ON public.officer_presidents TO dgkma_read;
  GRANT SELECT (year,role,monthly,annual,effective_on,version)
    ON public.dues_rates TO dgkma_read;
  GRANT SELECT (member_id,year,role,term_from,term_to,observed_on)
    ON public.dues_member_roles TO dgkma_read;
  IF n <> (SELECT count(*) FROM public.dues_assessment_members)
    OR NOT has_table_privilege('dgkma_read','public.dues_assessment_members','SELECT')
    OR has_any_column_privilege('dgkma_read','public.dues_assessment_members','UPDATE')
    OR has_column_privilege('dgkma_read','public.users','alumni_memo','SELECT')
    OR has_table_privilege('dgkma_dues','public.dues_assessment_members','SELECT') THEN
    RAISE EXCEPTION 'Unexpected assessment scope';
  END IF;
END $access$;
