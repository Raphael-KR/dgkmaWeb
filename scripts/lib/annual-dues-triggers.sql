CREATE FUNCTION public.check_dues_role_period() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $body$
BEGIN
  PERFORM 1 FROM public.users WHERE id = NEW.member_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.dues_source_reviews
    WHERE id=NEW.review_id AND year=NEW.year AND confirmed AND kind IN ('roles','opening')
      AND (member_id IS NULL OR member_id=NEW.member_id)) THEN
    RAISE EXCEPTION 'Role has no matching source review for year %', NEW.year;
  END IF;
  IF NEW.term_from IS NOT NULL AND EXISTS (SELECT 1 FROM public.dues_member_roles d
    WHERE d.id<>NEW.id AND d.member_id=NEW.member_id AND d.role=NEW.role AND d.year=NEW.year
      AND d.term_from IS NOT NULL AND daterange(d.term_from,d.term_to,'[]') && daterange(NEW.term_from,NEW.term_to,'[]')) THEN
    RAISE EXCEPTION 'Overlapping confirmed office terms for year %', NEW.year;
  END IF;
  RETURN NEW;
END $body$;
CREATE TRIGGER dues_role_period BEFORE INSERT OR UPDATE ON public.dues_member_roles
  FOR EACH ROW EXECUTE FUNCTION public.check_dues_role_period();

CREATE FUNCTION public.clear_withdrawn_dues_evidence() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $body$
BEGIN
  DELETE FROM public.dues_decisions WHERE member_id=NEW.id;
  DELETE FROM public.dues_member_roles WHERE member_id=NEW.id;
  DELETE FROM public.dues_source_reviews WHERE member_id=NEW.id;
  RETURN NEW;
END $body$;
CREATE TRIGGER clear_withdrawn_dues_evidence AFTER UPDATE OF alumni_status ON public.users
  FOR EACH ROW WHEN (OLD.alumni_status IS DISTINCT FROM NEW.alumni_status AND NEW.alumni_status='동문회 탈퇴자')
  EXECUTE FUNCTION public.clear_withdrawn_dues_evidence();
