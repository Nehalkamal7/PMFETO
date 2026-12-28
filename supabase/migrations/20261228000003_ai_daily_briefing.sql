-- ============================================================================
-- pmfetoai — Optional AI Daily Briefing & Smart Alerts Migration
-- Strictly opt-in (is_enabled defaults to false). Safe to re-run.
-- ============================================================================

-- 1. workspace_briefing_settings (per-user, per-workspace BYOK & SLA preferences)
create table if not exists public.workspace_briefing_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  is_enabled boolean not null default false,
  ai_provider text not null default 'gemini_studio'
    check (ai_provider in ('gemini_studio', 'groq', 'ollama')),
  encrypted_api_key text not null default '',
  model_name text not null default 'gemini-2.5-flash',
  key_last4 text not null default '',
  is_key_valid boolean not null default false,
  timezone text not null default 'UTC',
  -- JS weekday convention: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  work_days integer[] not null default array[1, 2, 3, 4, 5],
  work_start_time time not null default '09:00',
  work_end_time time not null default '17:00',
  reply_sla_minutes integer not null default 30
    check (reply_sla_minutes >= 5 and reply_sla_minutes <= 1440),
  updated_at timestamptz not null default now(),
  unique (org_id, user_id)
);

-- 2. daily_reports (preserves original_text separately from user edited_text)
create table if not exists public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  report_date date not null,
  source_type text not null default 'local_draft'
    check (source_type in ('ai', 'manual', 'local_draft')),
  original_text text not null default '',
  edited_text text not null default '',
  coverage_note text not null default '',
  generated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, user_id, report_date)
);

create index if not exists idx_briefing_settings_org_user
  on public.workspace_briefing_settings (org_id, user_id);
create index if not exists idx_daily_reports_org_user_date
  on public.daily_reports (org_id, user_id, report_date desc);

-- updated_at triggers
drop trigger if exists trg_briefing_settings_updated_at on public.workspace_briefing_settings;
create trigger trg_briefing_settings_updated_at
  before update on public.workspace_briefing_settings
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_daily_reports_updated_at on public.daily_reports;
create trigger trg_daily_reports_updated_at
  before update on public.daily_reports
  for each row execute function public.handle_updated_at();

-- Strict Row Level Security (private per user within their org)
alter table public.workspace_briefing_settings enable row level security;
alter table public.daily_reports enable row level security;

create policy "briefing_settings_select_own"
  on public.workspace_briefing_settings for select
  to authenticated
  using (
    (user_id = auth.uid() and public.is_org_member(org_id))
    or public.is_super_admin()
  );

create policy "briefing_settings_insert_own"
  on public.workspace_briefing_settings for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_org_member(org_id));

create policy "briefing_settings_update_own"
  on public.workspace_briefing_settings for update
  to authenticated
  using (user_id = auth.uid() and public.is_org_member(org_id))
  with check (user_id = auth.uid() and public.is_org_member(org_id));

create policy "briefing_settings_delete_own"
  on public.workspace_briefing_settings for delete
  to authenticated
  using (user_id = auth.uid() and public.is_org_member(org_id));

create policy "daily_reports_select_own"
  on public.daily_reports for select
  to authenticated
  using (
    (user_id = auth.uid() and public.is_org_member(org_id))
    or public.is_super_admin()
  );

create policy "daily_reports_insert_own"
  on public.daily_reports for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_org_member(org_id));

create policy "daily_reports_update_own"
  on public.daily_reports for update
  to authenticated
  using (user_id = auth.uid() and public.is_org_member(org_id))
  with check (user_id = auth.uid() and public.is_org_member(org_id));

create policy "daily_reports_delete_own"
  on public.daily_reports for delete
  to authenticated
  using (user_id = auth.uid() and public.is_org_member(org_id));
