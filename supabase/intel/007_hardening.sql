-- SnapTheory Data Intelligence: pin search_path on every intel function (Supabase linter 0011). Migration 007.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'intel' loop
    execute format('alter function %s set search_path = intel, pg_catalog, extensions', f.sig);
  end loop;
end $$;
