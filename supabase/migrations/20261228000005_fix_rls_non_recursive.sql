-- ============================================================================
-- pmfetoai — Idempotent Non-Recursive RLS Fix for profiles / organizations
-- Safe to re-run in Supabase SQL Editor.
-- ============================================================================

-- 1. SECURITY DEFINER helper functions (bypass RLS safely, no recursion)
create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'super_admin'
  );
$$;

create or replace function public.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin()
    or exists (
      select 1
      from public.organization_members
      where org_id = p_org_id
        and user_id = auth.uid()
    );
$$;

create or replace function public.is_org_admin(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin()
    or exists (
      select 1
      from public.organization_members
      where org_id = p_org_id
        and user_id = auth.uid()
        and role in ('owner', 'admin')
    );
$$;

create or replace function public.shares_org_with(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m1
    join public.organization_members m2 on m1.org_id = m2.org_id
    where m1.user_id = auth.uid()
      and m2.user_id = p_profile_id
  );
$$;

revoke all on function public.is_super_admin() from public, anon;
revoke all on function public.is_org_member(uuid) from public, anon;
revoke all on function public.is_org_admin(uuid) from public, anon;
revoke all on function public.shares_org_with(uuid) from public, anon;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;
grant execute on function public.shares_org_with(uuid) to authenticated;

-- 2. Non-recursive policies on profiles
drop policy if exists "profiles_select_self_or_org_peer" on public.profiles;
create policy "profiles_select_self_or_org_peer"
  on public.profiles for select
  to authenticated
  using (
    id = auth.uid()
    or public.is_super_admin()
    or public.shares_org_with(id)
  );

-- 3. Non-recursive policies on organizations (owner can always read their org immediately)
drop policy if exists "organizations_select_member" on public.organizations;
create policy "organizations_select_member"
  on public.organizations for select
  to authenticated
  using (
    owner_id = auth.uid()
    or public.is_org_member(id)
  );

-- 4. Non-recursive policies on organization_members (users can always read their own memberships)
drop policy if exists "org_members_select_same_org" on public.organization_members;
create policy "org_members_select_same_org"
  on public.organization_members for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_org_member(org_id)
  );

-- 5. Ensure authenticated role has basic table grants (no-op if already granted)
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on public.projects to authenticated;

-- 6. Reload PostgREST schema cache immediately
notify pgrst, 'reload schema';
