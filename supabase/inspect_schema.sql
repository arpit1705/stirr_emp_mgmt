-- Read-only: describes the current public schema (columns, constraints,
-- indexes, RLS, policies, grants, triggers, functions, buckets, row counts).
-- Run in Supabase Dashboard → SQL Editor and copy the single JSON result.
select jsonb_pretty(jsonb_build_object(
  'columns', (
    select jsonb_object_agg(table_name, cols) from (
      select table_name,
             jsonb_agg(format('%s %s%s%s', column_name, data_type,
                              case when is_nullable = 'NO' then ' not null' else '' end,
                              coalesce(' default ' || column_default, ''))
                       order by ordinal_position) as cols
        from information_schema.columns
       where table_schema = 'public'
       group by table_name) x),
  'row_counts', (
    select jsonb_object_agg(t.tablename,
             (xpath('/row/c/text()',
                    query_to_xml(format('select count(*) as c from public.%I', t.tablename), false, true, '')))[1]::text::bigint)
      from pg_tables t
     where t.schemaname = 'public'),
  'rls', (
    select jsonb_object_agg(c.relname, case when c.relrowsecurity then 'on' else 'OFF' end)
      from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'),
  'constraints', (
    select jsonb_agg(format('%s %s: %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) order by conrelid::regclass::text, conname)
      from pg_constraint
     where connamespace = 'public'::regnamespace),
  'indexes', (
    select jsonb_agg(indexdef order by tablename, indexname)
      from pg_indexes
     where schemaname = 'public'),
  'policies', (
    select jsonb_agg(format('%s.%s.%s %s to %s using (%s) check (%s)',
                            schemaname, tablename, policyname, cmd, roles, qual, with_check))
      from pg_policies
     where schemaname in ('public', 'storage')),
  'grants', (
    select jsonb_agg(g)
      from (select format('%s on %s: %s', grantee, table_name, string_agg(privilege_type, ',' order by privilege_type)) as g
              from information_schema.role_table_grants
             where table_schema = 'public' and grantee in ('anon', 'authenticated')
             group by grantee, table_name
             order by table_name, grantee) x),
  'triggers', (
    select jsonb_agg(format('%s on %s.%s -> %s', t.tgname, n.nspname, c.relname, t.tgfoid::regproc))
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where not t.tgisinternal and n.nspname in ('public', 'auth', 'storage')),
  'functions', (
    select jsonb_agg(p.oid::regprocedure::text)
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace),
  'buckets', (
    select jsonb_agg(jsonb_build_object('id', id, 'public', public))
      from storage.buckets)
));
