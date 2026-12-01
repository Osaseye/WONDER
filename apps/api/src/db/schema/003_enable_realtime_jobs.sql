-- ============================================================================
-- WONDER Migration 003: Enable Supabase Realtime WebSockets on public.jobs
-- ============================================================================

alter table public.jobs replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'jobs'
  ) then
    alter publication supabase_realtime add table public.jobs;
  end if;
end $$;
