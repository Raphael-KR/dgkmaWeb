-- Called after both roster position columns exist, within the caller's transaction.
ALTER TABLE public.account_change_history DROP CONSTRAINT IF EXISTS account_change_fields_check;
ALTER TABLE public.account_change_history ADD CONSTRAINT account_change_fields_check CHECK (
    cardinality(fields) > 0 AND fields <@ ARRAY['name','email','phoneNumber','profileImage',
      'kakaoBirthday','birthDate','residenceAddress','activityRegion','affiliation','joinedAt','alumniPosition','regionalAssociationPosition']::text[]
  );

CREATE OR REPLACE FUNCTION public.record_account_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  changed text[] := array_remove(ARRAY[
    CASE WHEN OLD.name IS DISTINCT FROM NEW.name THEN 'name' END,
    CASE WHEN OLD.email IS DISTINCT FROM NEW.email THEN 'email' END,
    CASE WHEN OLD.phone_number IS DISTINCT FROM NEW.phone_number THEN 'phoneNumber' END,
    CASE WHEN OLD.profile_image IS DISTINCT FROM NEW.profile_image THEN 'profileImage' END,
    CASE WHEN ROW(OLD.birthday, OLD.birthday_type, OLD.is_leap_month) IS DISTINCT FROM
              ROW(NEW.birthday, NEW.birthday_type, NEW.is_leap_month) THEN 'kakaoBirthday' END,
    CASE WHEN OLD.birth_date IS DISTINCT FROM NEW.birth_date THEN 'birthDate' END,
    CASE WHEN OLD.residence_address IS DISTINCT FROM NEW.residence_address THEN 'residenceAddress' END,
    CASE WHEN OLD.activity_region IS DISTINCT FROM NEW.activity_region THEN 'activityRegion' END,
    CASE WHEN OLD.affiliation IS DISTINCT FROM NEW.affiliation THEN 'affiliation' END,
    CASE WHEN OLD.alumni_position IS DISTINCT FROM NEW.alumni_position THEN 'alumniPosition' END,
    CASE WHEN OLD.regional_association_position IS DISTINCT FROM NEW.regional_association_position THEN 'regionalAssociationPosition' END,
    CASE WHEN OLD.joined_at IS DISTINCT FROM NEW.joined_at THEN 'joinedAt' END
  ], NULL);
BEGIN
  IF cardinality(changed) > 0 THEN
    INSERT INTO public.account_change_history (member_id, actor_id, actor_kind, fields)
    VALUES (NEW.id, nullif(current_setting('dgkma.account_actor',true),'')::uuid,
      coalesce(nullif(current_setting('dgkma.account_actor_kind',true),''),'system'), changed);
  END IF;
  RETURN NULL;
END;
$$;
