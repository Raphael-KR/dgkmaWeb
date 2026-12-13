-- Development DDL only. Execute in the caller's transaction with stop-on-error.
DO $guard$
BEGIN
  IF current_database() <> 'heliumdb' THEN
    RAISE EXCEPTION 'Expected the development database';
  END IF;
END
$guard$;

CREATE TABLE public.heritage_records (
  kind text NOT NULL CHECK (kind IN ('timeline', 'award', 'document')),
  source_id text NOT NULL CHECK (source_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  display_order integer NOT NULL CHECK (display_order > 0),
  source_ref text NOT NULL,
  payload jsonb NOT NULL,
  document_sha256 text,
  PRIMARY KEY (kind, source_id),
  UNIQUE (kind, display_order),
  CHECK (source_ref = CASE kind
    WHEN 'timeline' THEN 'shared/heritage/timeline.json'
    WHEN 'award' THEN 'shared/heritage/awards.json'
    WHEN 'document' THEN 'shared/heritage/documents.json'
  END),
  CHECK ((jsonb_typeof(payload) = 'object' AND
    jsonb_typeof(payload->'title') = 'string' AND btrim(payload->>'title') <> '' AND
    CASE kind
      WHEN 'document' THEN
        payload - ARRAY['title','src'] = '{}'::jsonb AND
        payload->>'src' ~ '^/documents/heritage/[A-Za-z0-9_-]+[.](pdf|txt|docx|hwpx|png|jpe?g)$' AND
        document_sha256 ~ '^[a-f0-9]{64}$'
      ELSE
        document_sha256 IS NULL AND payload->>'date' ~ '^[0-9]{4}(-[0-9]{2}){0,2}$' AND
        CASE kind
          WHEN 'timeline' THEN
            payload - ARRAY['title','date','description','highlight','presidentTerm','donations',
              'albumIds','documentIds','sources'] = '{}'::jsonb
          WHEN 'award' THEN
            payload - ARRAY['title','date','issuer','kind','recipient','citation','albumIds',
              'sources'] = '{}'::jsonb AND jsonb_typeof(payload->'recipient') = 'object'
        END
    END) IS TRUE)
);

CREATE TABLE public.heritage_albums (
  kind text NOT NULL CHECK (kind IN ('album', 'photo')),
  source_id text NOT NULL CHECK (source_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  display_order integer NOT NULL CHECK (display_order > 0),
  source_ref text NOT NULL CHECK (source_ref = 'catalog.json'),
  payload jsonb NOT NULL,
  file_bytes bigint,
  file_type text,
  file_generation text,
  PRIMARY KEY (kind, source_id),
  UNIQUE (kind, display_order),
  CHECK ((jsonb_typeof(payload) = 'object' AND
    CASE kind
      WHEN 'album' THEN
        payload - ARRAY['date','title','description','coverPhotoId','photoIds'] = '{}'::jsonb AND
        jsonb_typeof(payload->'title') = 'string' AND btrim(payload->>'title') <> '' AND
        payload->>'date' ~ '^[0-9]{4}(-[0-9]{2}){0,2}$' AND
        jsonb_typeof(payload->'photoIds') = 'array' AND
        (payload->'photoIds') ? (payload->>'coverPhotoId') AND
        file_bytes IS NULL AND file_type IS NULL AND file_generation IS NULL
      WHEN 'photo' THEN
        payload - ARRAY['caption','credit','file'] = '{}'::jsonb AND
        jsonb_typeof(payload->'caption') = 'string' AND btrim(payload->>'caption') <> '' AND
        payload->>'file' ~ '^[a-f0-9]{64}[.](jpg|png|webp|gif)$' AND
        file_bytes > 0 AND file_type IN ('image/jpeg','image/png','image/webp','image/gif') AND
        btrim(file_generation) <> ''
    END) IS TRUE)
);

REVOKE ALL ON public.heritage_records, public.heritage_albums FROM PUBLIC;
