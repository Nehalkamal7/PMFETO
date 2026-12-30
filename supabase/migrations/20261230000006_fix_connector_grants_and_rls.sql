-- ============================================================================
-- pmfetoai — Fix missing table GRANTs causing "permission denied for table connectors"
-- Safe & idempotent: run once in Supabase SQL Editor.
-- ============================================================================

-- 1. Grant authenticated role access on ALL application tables (RLS still enforces tenant isolation!)
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on public.projects to authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert, update, delete on public.connectors to authenticated;
grant select, insert, update, delete on public.sync_logs to authenticated;
grant select, insert, update, delete on public.app_settings to authenticated;

-- Optional AI Daily Briefing tables (if migration 000003 ran)
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'workspace_briefing_settings') then
    grant select, insert, update, delete on public.workspace_briefing_settings to authenticated;
  end if;
  if exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'daily_reports') then
    grant select, insert, update, delete on public.daily_reports to authenticated;
  end if;
end $$;

-- 2. Re-ensure RLS policies on connectors allow org owners/admins (and super_admin) to manage integrations
alter table public.connectors enable row level security;

drop policy if exists "connectors_select_member" on public.connectors;
create policy "connectors_select_member"
  on public.connectors for select
  to authenticated
  using (public.is_org_member(org_id));

drop policy if exists "connectors_insert_admin" on public.connectors;
create policy "connectors_insert_admin"
  on public.connectors for insert
  to authenticated
  with check (
    public.is_org_admin(org_id)
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists "connectors_update_admin" on public.connectors;
create policy "connectors_update_admin"
  on public.connectors for update
  to authenticated
  using (public.is_org_admin(org_id))
  with check (public.is_org_admin(org_id));

drop policy if exists "connectors_delete_admin" on public.connectors;
create policy "connectors_delete_admin"
  on public.connectors for delete
  to authenticated
  using (public.is_org_admin(org_id));

-- 3. Reload PostgREST schema cache immediately
notify pgrst, 'reload schema';
