-- ============================================================================
-- pmfetoai — Initial Multi-Tenant Schema & Strict Row Level Security (RLS)
-- Target: Supabase Free Tier (Postgres 15+, Auth, Realtime — NO Ably)
-- ============================================================================

-- Extensions
create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. ENUM TYPES
-- ============================================================================

do $$ begin
  create type public.user_role as enum ('super_admin', 'admin', 'member');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.org_member_role as enum ('owner', 'admin', 'member');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.task_status as enum ('todo', 'in_progress', 'review', 'done', 'blocked');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.task_priority as enum ('low', 'medium', 'high', 'urgent');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.connector_status as enum ('active', 'paused', 'error', 'disconnected');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.sync_status as enum ('running', 'success', 'partial', 'failed');
exception
  when duplicate_object then null;
end $$;

-- ============================================================================
-- 2. TABLES
-- ============================================================================

-- 2.1 profiles (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text not null,
  role public.user_role not null default 'member',
  preferred_lang text not null default 'en' check (preferred_lang in ('en', 'ar')),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.2 organizations (multi-tenant workspaces)
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  owner_id uuid references public.profiles (id) on delete set null,
  plan_tier text not null default 'free' check (plan_tier in ('free')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.3 organization_members (workspace membership & tenant roles)
create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.org_member_role not null default 'member',
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);

-- 2.4 projects
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 140),
  description text not null default '',
  status text not null default 'active' check (status in ('active', 'archived')),
  color text not null default '#52525b',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, org_id) -- enables composite FK from tasks to guarantee tenant integrity
);

-- 2.5 tasks (normalized cross-platform model)
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  project_id uuid not null,
  title text not null check (char_length(trim(title)) between 1 and 240),
  description text not null default '',
  status public.task_status not null default 'todo',
  priority public.task_priority not null default 'medium',
  assignee_name text,
  due_date timestamptz,
  source_platform text not null default 'manual',
  external_id text,
  metadata_json jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_project_org_fk
    foreign key (project_id, org_id)
    references public.projects (id, org_id)
    on delete cascade
);

-- 2.6 connectors (encrypted external tool integrations)
create table if not exists public.connectors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  provider text not null check (char_length(trim(provider)) between 2 and 60),
  status public.connector_status not null default 'disconnected',
  encrypted_config_json text not null default '',
  sync_interval_sec integer not null default 900 check (sync_interval_sec >= 60 and sync_interval_sec <= 86400),
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, org_id)
);

-- 2.7 sync_logs (audit trail for connector sync runs)
create table if not exists public.sync_logs (
  id uuid primary key default gen_random_uuid(),
  connector_id uuid not null references public.connectors (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  status public.sync_status not null default 'running',
  items_synced integer not null default 0 check (items_synced >= 0),
  error_message text,
  created_at timestamptz not null default now()
);

-- 2.8 app_settings (singleton global admin configuration)
create table if not exists public.app_settings (
  id integer primary key default 1 check (id = 1),
  feature_flags jsonb not null default '{
    "ai_assistant": true,
    "connector_sync": true,
    "allow_public_signup": true,
    "desktop_auto_update_check": true
  }'::jsonb,
  enabled_connectors text[] not null default array['github', 'jira', 'trello', 'linear', 'csv'],
  active_ai_provider text not null default 'none',
  latest_desktop_version text not null default '0.1.0',
  download_url text not null default '',
  maintenance_mode boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================

create index if not exists idx_org_members_user on public.organization_members (user_id);
create index if not exists idx_org_members_org on public.organization_members (org_id);
create index if not exists idx_projects_org on public.projects (org_id);
create index if not exists idx_tasks_org_status on public.tasks (org_id, status);
create index if not exists idx_tasks_project on public.tasks (project_id);
create index if not exists idx_tasks_due_date on public.tasks (due_date) where due_date is not null;
create unique index if not exists idx_tasks_external_unique
  on public.tasks (org_id, source_platform, external_id)
  where external_id is not null;
create index if not exists idx_connectors_org on public.connectors (org_id);
create index if not exists idx_sync_logs_connector on public.sync_logs (connector_id, created_at desc);
create index if not exists idx_sync_logs_org on public.sync_logs (org_id, created_at desc);

-- ============================================================================
-- 4. HELPER FUNCTIONS (SECURITY DEFINER to avoid recursive RLS)
-- ============================================================================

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

-- Restrict helper execution to authenticated users only
revoke all on function public.is_super_admin() from public, anon;
revoke all on function public.is_org_member(uuid) from public, anon;
revoke all on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;

-- Atomic workspace creation RPC (solves onboarding chicken-and-egg RLS cleanly)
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

  -- Generate safe slug when omitted
  v_base_slug := lower(regexp_replace(coalesce(nullif(trim(p_slug), ''), v_clean_name), '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := trim(both '-' from v_base_slug);
  if char_length(v_base_slug) < 3 then
    v_base_slug := 'workspace';
  end if;
  v_base_slug := left(v_base_slug, 52);

  v_final_slug := v_base_slug;
  if exists (select 1 from public.organizations where slug = v_final_slug) then
    v_final_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;

  insert into public.organizations (name, slug, owner_id, plan_tier)
  values (v_clean_name, v_final_slug, v_user_id, 'free')
  returning * into v_org;

  insert into public.organization_members (org_id, user_id, role)
  values (v_org.id, v_user_id, 'owner');

  return v_org;
end;
$$;

revoke all on function public.create_organization_with_owner(text, text) from public, anon;
grant execute on function public.create_organization_with_owner(text, text) to authenticated;

-- ============================================================================
-- 5. TRIGGERS
-- ============================================================================

-- Generic updated_at stamper
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_organizations_updated_at on public.organizations;
create trigger trg_organizations_updated_at
  before update on public.organizations
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_tasks_updated_at on public.tasks;
create trigger trg_tasks_updated_at
  before update on public.tasks
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_connectors_updated_at on public.connectors;
create trigger trg_connectors_updated_at
  before update on public.connectors
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at
  before update on public.app_settings
  for each row execute function public.handle_updated_at();

-- Auto-create profile when a new user signs up via Supabase Auth
-- Always forces role = 'member' regardless of client-supplied metadata
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lang text;
begin
  v_lang := case
    when coalesce(new.raw_user_meta_data ->> 'preferred_lang', 'en') = 'ar' then 'ar'
    else 'en'
  end;

  insert into public.profiles (id, full_name, email, role, preferred_lang)
  values (
    new.id,
    left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1))), 120),
    new.email,
    'member',
    v_lang
  )
  on conflict (id) do update
    set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Prevent privilege escalation on profiles.role by non-super-admins
create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.role() = 'authenticated'
     and not public.is_super_admin() then
    raise exception 'Only super_admin can modify user roles';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_prevent_role_escalation on public.profiles;
create trigger trg_profiles_prevent_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_role_escalation();

-- Keep sync_logs.org_id strictly derived from its parent connector
create or replace function public.sync_log_set_org_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
begin
  select org_id into v_org_id
  from public.connectors
  where id = new.connector_id;

  if v_org_id is null then
    raise exception 'Connector not found for sync_log';
  end if;

  new.org_id := v_org_id;
  return new;
end;
$$;

drop trigger if exists trg_sync_logs_set_org on public.sync_logs;
create trigger trg_sync_logs_set_org
  before insert or update of connector_id, org_id on public.sync_logs
  for each row execute function public.sync_log_set_org_id();

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.projects enable row level security;
alter table public.tasks enable row level security;
alter table public.connectors enable row level security;
alter table public.sync_logs enable row level security;
alter table public.app_settings enable row level security;

-- 6.1 profiles
create policy "profiles_select_self_or_org_peer"
  on public.profiles for select
  to authenticated
  using (
    id = auth.uid()
    or public.is_super_admin()
    or exists (
      select 1
      from public.organization_members m1
      join public.organization_members m2 on m1.org_id = m2.org_id
      where m1.user_id = auth.uid()
        and m2.user_id = profiles.id
    )
  );

create policy "profiles_insert_self"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid() and role = 'member');

create policy "profiles_update_self_or_super_admin"
  on public.profiles for update
  to authenticated
  using (id = auth.uid() or public.is_super_admin())
  with check (id = auth.uid() or public.is_super_admin());

-- 6.2 organizations
create policy "organizations_select_member"
  on public.organizations for select
  to authenticated
  using (public.is_org_member(id));

create policy "organizations_insert_authenticated"
  on public.organizations for insert
  to authenticated
  with check (owner_id = auth.uid() or public.is_super_admin());

create policy "organizations_update_admin"
  on public.organizations for update
  to authenticated
  using (public.is_org_admin(id))
  with check (public.is_org_admin(id));

create policy "organizations_delete_owner_or_super"
  on public.organizations for delete
  to authenticated
  using (owner_id = auth.uid() or public.is_super_admin());

-- 6.3 organization_members
create policy "org_members_select_same_org"
  on public.organization_members for select
  to authenticated
  using (public.is_org_member(org_id));

create policy "org_members_insert_admin"
  on public.organization_members for insert
  to authenticated
  with check (public.is_org_admin(org_id));

create policy "org_members_update_admin"
  on public.organization_members for update
  to authenticated
  using (public.is_org_admin(org_id))
  with check (public.is_org_admin(org_id));

create policy "org_members_delete_admin_or_self"
  on public.organization_members for delete
  to authenticated
  using (
    public.is_org_admin(org_id)
    or (user_id = auth.uid() and role <> 'owner')
  );

-- 6.4 projects
create policy "projects_select_member"
  on public.projects for select
  to authenticated
  using (public.is_org_member(org_id));

create policy "projects_insert_member"
  on public.projects for insert
  to authenticated
  with check (
    public.is_org_member(org_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "projects_update_member"
  on public.projects for update
  to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id));

create policy "projects_delete_admin"
  on public.projects for delete
  to authenticated
  using (public.is_org_admin(org_id));

-- 6.5 tasks
create policy "tasks_select_member"
  on public.tasks for select
  to authenticated
  using (public.is_org_member(org_id));

create policy "tasks_insert_member"
  on public.tasks for insert
  to authenticated
  with check (
    public.is_org_member(org_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "tasks_update_member"
  on public.tasks for update
  to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id));

create policy "tasks_delete_member_or_admin"
  on public.tasks for delete
  to authenticated
  using (
    public.is_org_admin(org_id)
    or (public.is_org_member(org_id) and created_by = auth.uid())
  );

-- 6.6 connectors (org admins manage; members can view status)
create policy "connectors_select_member"
  on public.connectors for select
  to authenticated
  using (public.is_org_member(org_id));

create policy "connectors_insert_admin"
  on public.connectors for insert
  to authenticated
  with check (
    public.is_org_admin(org_id)
    and (user_id is null or user_id = auth.uid())
  );

create policy "connectors_update_admin"
  on public.connectors for update
  to authenticated
  using (public.is_org_admin(org_id))
  with check (public.is_org_admin(org_id));

create policy "connectors_delete_admin"
  on public.connectors for delete
  to authenticated
  using (public.is_org_admin(org_id));

-- 6.7 sync_logs (read by org members; written by org admins or backend service_role)
create policy "sync_logs_select_member"
  on public.sync_logs for select
  to authenticated
  using (public.is_org_member(org_id));

create policy "sync_logs_insert_admin"
  on public.sync_logs for insert
  to authenticated
  with check (public.is_org_admin(org_id));

create policy "sync_logs_update_admin"
  on public.sync_logs for update
  to authenticated
  using (public.is_org_admin(org_id))
  with check (public.is_org_admin(org_id));

create policy "sync_logs_delete_admin"
  on public.sync_logs for delete
  to authenticated
  using (public.is_org_admin(org_id));

-- 6.8 app_settings (global singleton: readable by authenticated users, writable only by super_admin)
create policy "app_settings_select_authenticated"
  on public.app_settings for select
  to authenticated
  using (true);

create policy "app_settings_insert_super_admin"
  on public.app_settings for insert
  to authenticated
  with check (public.is_super_admin());

create policy "app_settings_update_super_admin"
  on public.app_settings for update
  to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

create policy "app_settings_delete_super_admin"
  on public.app_settings for delete
  to authenticated
  using (public.is_super_admin());

-- ============================================================================
-- 7. SUPABASE REALTIME (NO Ably — native Postgres Changes)
-- ============================================================================

alter table public.tasks replica identity full;
alter table public.sync_logs replica identity full;

do $$ begin
  alter publication supabase_realtime add table public.tasks;
exception
  when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.sync_logs;
exception
  when duplicate_object then null;
end $$;

-- ============================================================================
-- 8. INITIAL SINGLETON ROW
-- ============================================================================

insert into public.app_settings (
  id,
  feature_flags,
  enabled_connectors,
  active_ai_provider,
  latest_desktop_version,
  download_url,
  maintenance_mode
)
values (
  1,
  '{
    "ai_assistant": true,
    "connector_sync": true,
    "allow_public_signup": true,
    "desktop_auto_update_check": true
  }'::jsonb,
  array['github', 'jira', 'trello', 'linear', 'csv'],
  'none',
  '0.1.0',
  '',
  false
)
on conflict (id) do nothing;
