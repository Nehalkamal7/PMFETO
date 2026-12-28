-- ============================================================================
-- pmfetoai — Super Admin Controls Migration (additive, safe to re-run)
-- ============================================================================

-- 1. Account status on profiles (active / suspended)
alter table public.profiles
  add column if not exists status text not null default 'active';

do $$ begin
  alter table public.profiles
    add constraint profiles_status_check check (status in ('active', 'suspended'));
exception
  when duplicate_object then null;
end $$;

create index if not exists idx_profiles_role_status on public.profiles (role, status);

-- 2. Extend app_settings with AI model name and global connector defaults/rate limits
alter table public.app_settings
  add column if not exists active_ai_model text not null default '';

alter table public.app_settings
  add column if not exists connector_defaults jsonb not null default '{
    "default_sync_interval_sec": 900,
    "max_requests_per_min": 60,
    "max_retries": 3
  }'::jsonb;

-- 3. Harden role/status protection trigger so only super_admin can change role or status
create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.role is distinct from old.role or new.status is distinct from old.status)
     and auth.role() = 'authenticated'
     and not public.is_super_admin() then
    raise exception 'Only super_admin can modify user roles or account status';
  end if;
  return new;
end;
$$;

-- 4. Update default enabled_connectors to include all Universal Connector Hub providers
update public.app_settings
set enabled_connectors = array[
  'odoo',
  'notion',
  'clickup',
  'jira',
  'google_sheets',
  'excel_csv',
  'slack',
  'discord',
  'whatsapp_bridge',
  'custom_webhook'
]
where id = 1
  and enabled_connectors = array['github', 'jira', 'trello', 'linear', 'csv'];
