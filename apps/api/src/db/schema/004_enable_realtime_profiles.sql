-- ============================================================================
-- WONDER Migration 004: Enable Supabase Realtime WebSockets on profiles & credit_transactions
-- ============================================================================

alter table public.profiles replica identity full;
alter table public.credit_transactions replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'credit_transactions'
  ) then
    alter publication supabase_realtime add table public.credit_transactions;
  end if;
end $$;
