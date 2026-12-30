-- PostgreSQL only. Run before allowing follower-only writes.
-- Resolve the actual enum type used by the current posts table.
DO $$
DECLARE
  visibility_type regtype;
  kind "char";
BEGIN
  SELECT a.atttypid::regtype, t.typtype INTO STRICT visibility_type, kind
  FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
  WHERE a.attrelid = 'posts'::regclass AND a.attname = 'visibility_type' AND NOT a.attisdropped;
  IF kind = 'e' THEN
    EXECUTE format('ALTER TYPE %s ADD VALUE IF NOT EXISTS %L', visibility_type, 'FOLLOWERS_ONLY');
  END IF;
END $$;
