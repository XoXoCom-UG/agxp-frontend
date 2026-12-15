-- ============================================================================
-- DIAGNOSTIC — only reads the catalogs, changes nothing, cannot fail.
--
-- Run it in the SQL Editor and send me the result (a single "report" cell).
-- With it I can see for sure why "Create Agent" gives an RLS error:
--   * tables         → do the tables exist and is RLS on?
--   * agents_columns → does the created_by column exist, what default does it have?
--   * policies       → which policies exist; "permissive: RESTRICTIVE" would block
--                      the insert even though my permissive policy exists
--   * roles          → the policy must be on {authenticated}
--
-- Note: "me" comes out null here — that is normal, the SQL Editor runs
-- without a user JWT.

select jsonb_pretty(jsonb_build_object(
  'tables', (
    select jsonb_agg(jsonb_build_object('table', c.relname, 'rls_enabled', c.relrowsecurity))
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('agents', 'agent_methods')
  ),
  'agents_columns', (
    select jsonb_agg(jsonb_build_object(
             'col', column_name, 'type', data_type,
             'nullable', is_nullable, 'default', column_default)
             order by ordinal_position)
    from information_schema.columns
    where table_schema = 'public' and table_name = 'agents'
  ),
  'policies', (
    select jsonb_agg(jsonb_build_object(
             'table', tablename, 'name', policyname, 'permissive', permissive,
             'roles', roles, 'cmd', cmd, 'using', qual, 'with_check', with_check))
    from pg_policies
    where schemaname = 'public' and tablename in ('agents', 'agent_methods')
  ),
  'me', auth.uid()
)) as report;
