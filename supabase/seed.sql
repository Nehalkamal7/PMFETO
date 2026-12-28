-- ============================================================================
-- pmfetoai — Seed Data (safe to re-run)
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
  'https://github.com/your-org/pmfetoai/releases/latest',
  false
)
on conflict (id) do update set
  feature_flags = excluded.feature_flags,
  enabled_connectors = excluded.enabled_connectors,
  updated_at = now();

-- To promote an existing signed-up user to super_admin, run in Supabase SQL Editor:
-- update public.profiles set role = 'super_admin' where email = 'you@example.com';
