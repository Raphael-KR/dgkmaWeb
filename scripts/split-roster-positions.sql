-- Only previously classified, single-office entries are moved.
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
LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE classified_positions (label text PRIMARY KEY, destination text NOT NULL) ON COMMIT DROP;
INSERT INTO classified_positions VALUES
  ('마포구한의사회장','regional'), ('경기도한의사회','regional'), ('경기도한의사회장','regional'),
  ('고양시분회장','regional'), ('고양시한의사회 명예회장','regional'), ('고양시한의사회장','regional'),
  ('서울시한의사회감사','regional'), ('성북구한의사회장','regional'), ('수원시한의사회장','regional'),
  ('안양시한의사회장','regional'), ('의정부시한의사회장','regional'),
  ('동국대학교한의과대학 학장','workplace'), ('정회원','discard');

CREATE TEMP TABLE office_moves ON COMMIT DROP AS
  SELECT u.id, u.alumni_position AS original, c.destination
  FROM public.users u JOIN classified_positions c ON c.label = btrim(u.alumni_position);
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM office_moves m JOIN public.users u USING (id)
    WHERE (m.destination = 'regional' AND nullif(btrim(u.regional_association_position),'') IS NOT NULL
            AND u.regional_association_position <> m.original)
       OR (m.destination = 'workplace' AND nullif(btrim(u.affiliation),'') IS NOT NULL
            AND u.affiliation <> m.original)
  ) THEN RAISE EXCEPTION 'Destination already contains a different title'; END IF;
END $$;
SELECT count(*) FILTER (WHERE destination='regional') AS move_regional,
       count(*) FILTER (WHERE destination='workplace') AS move_workplace,
       count(*) FILTER (WHERE destination='discard') AS clear_nonoffice
FROM office_moves;
\if :apply
  SET LOCAL dgkma.account_source = 'cli';
  SET LOCAL dgkma.account_reason = '본회와 지역 한의사회 직책 분류';
  UPDATE public.users u SET alumni_position = NULL,
    regional_association_position = CASE WHEN m.destination='regional' THEN m.original ELSE u.regional_association_position END,
    affiliation = CASE WHEN m.destination='workplace' THEN m.original ELSE u.affiliation END
  FROM office_moves m WHERE u.id=m.id;
  DO $$
  BEGIN
    IF EXISTS (
      SELECT FROM office_moves m JOIN public.users u USING (id)
      WHERE u.alumni_position IS NOT NULL
         OR (m.destination='regional' AND u.regional_association_position IS DISTINCT FROM m.original)
         OR (m.destination='workplace' AND u.affiliation IS DISTINCT FROM m.original)
    ) THEN RAISE EXCEPTION 'Position verification failed'; END IF;
  END $$;
  COMMIT;
\else
  ROLLBACK;
\endif
