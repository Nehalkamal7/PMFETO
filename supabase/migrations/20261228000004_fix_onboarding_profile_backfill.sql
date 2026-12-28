-- ============================================================================
-- pmfetoai — Onboarding Safety Fix (profile backfill + slug trim + RPC guard)
-- Safe to re-run in Supabase SQL Editor.
-- ============================================================================

-- 1. Backfill missing public.profiles rows for any users who signed up
--    before the on_auth_user_created trigger existed
insert into public.profiles (id, full_name, email, role, preferred_lang)
select
  u.id,
  left(trim(coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1))), 120),
  coalesce(u.email, ''),
  'member',
  case when coalesce(u.raw_user_meta_data ->> 'preferred_lang', 'en') = 'ar' then 'ar' else 'en' end
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

-- 2. Harden create_organization_with_owner:
--    - Ensures caller's public.profiles row exists before inserting FK rows
--    - Trims any trailing '-' produced by left(v_base_slug, 52)
--    - Guarantees caller can immediately read back the created organization
create or replace function public.create_organization_with_owner(
  p_name text,
  p_slug text default null
)
returns public.organizations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_full_name text;
  v_clean_name text := trim(coalesce(p_name, ''));
  v_base_slug text;
  v_final_slug text;
  v_org public.organizations;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 120 then
    raise exception 'Organization name must be between 2 and 120 characters';
  end if;

  -- Ensure profile row exists so FK on organizations.owner_id & organization_members.user_id never fails
  select
    coalesce(u.email, ''),
    left(trim(coalesce(u.raw_user_meta_data ->> 'full_name', split_part(coalesce(u.email, 'user'), '@', 1))), 120)
  into v_email, v_full_name
  from auth.users u
  where u.id = v_user_id;

  insert into public.profiles (id, full_name, email, role, preferred_lang)
  values (v_user_id, coalesce(nullif(v_full_name, ''), 'User'), coalesce(v_email, ''), 'member', 'en')
  on conflict (id) do nothing;

  -- Generate strictly valid slug matching ^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$
  v_base_slug := lower(regexp_replace(coalesce(nullif(trim(p_slug), ''), v_clean_name), '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := trim(both '-' from left(trim(both '-' from v_base_slug), 52));
  if char_length(v_base_slug) < 3 then
    v_base_slug := 'workspace';
  end if;

  v_final_slug := v_base_slug;
  if exists (select 1 from public.organizations where slug = v_final_slug) then
    v_final_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;

  insert into public.organizations (name, slug, owner_id, plan_tier)
  values (v_clean_name, v_final_slug, v_user_id, 'free')
  returning * into v_org;

  insert into public.organization_members (org_id, user_id, role)
  values (v_org.id, v_user_id, 'owner')
  on conflict (org_id, user_id) do nothing;

  return v_org;
end;
$$;

revoke all on function public.create_organization_with_owner(text, text) from public, anon;
grant execute on function public.create_organization_with_owner(text, text) to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;
grant execute on function public.is_super_admin() to authenticated;
