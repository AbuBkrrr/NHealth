-- Hosted Postgres such as Supabase publishes every table in the public schema through a public
-- "Data API". N-Health never uses it, so turn on row level security on every table with no
-- policies: the Data API then returns nothing, while the N-Health server (the tables' owner)
-- works as before. Harmless on a plain Postgres server.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;
