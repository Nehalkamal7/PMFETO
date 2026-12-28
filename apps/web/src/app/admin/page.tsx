'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  Activity,
  Check,
  Loader2,
  Plug,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { API_BASE_URL, getSupabaseClient } from '@/lib/supabase/client';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { cn, formatDateTime, formatRelativeDate } from '@/lib/utils';
import type { AppSettings, Profile, SyncLog, UserRole } from '@/lib/types';

interface AdminUserRow extends Profile {
  workspace_count: number;
}

type AdminTab = 'users' | 'connectors' | 'health' | 'platform';

const AI_PROVIDERS = [
  { value: 'none', label: 'None (Disabled)' },
  { value: 'groq', label: 'Groq (Free Tier)' },
  { value: 'gemini', label: 'Gemini Free Tier' },
  { value: 'ollama', label: 'Local Ollama' },
];

export default function SuperAdminPage() {
  const { profile, session, user } = useAuth();
  const { t, lang } = useI18n();

  const isSuperAdmin = profile?.role === 'super_admin';

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [loading, setLoading] = useState(true);

  // Module 1: Users & Workspaces
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [orgCount, setOrgCount] = useState(0);
  const [activeConnectorsCount, setActiveConnectorsCount] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [orgNames, setOrgNames] = useState<Map<string, string>>(new Map());

  // Module 2 & 4: Global app_settings
  const [enabledConnectors, setEnabledConnectors] = useState<string[]>([]);
  const [defaultIntervalSec, setDefaultIntervalSec] = useState(900);
  const [maxRequestsPerMin, setMaxRequestsPerMin] = useState(60);
  const [maxRetries, setMaxRetries] = useState(3);
  const [aiProvider, setAiProvider] = useState('none');
  const [aiModel, setAiModel] = useState('');
  const [latestVersion, setLatestVersion] = useState('0.1.0');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [allowPublicSignup, setAllowPublicSignup] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  // Module 3: Global Sync Logs
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([]);
  const [logStatusFilter, setLogStatusFilter] = useState<string>('all');
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  // Feedback
  const [savingSettings, setSavingSettings] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }

    const supabase = getSupabaseClient();
    const [profilesRes, membershipsRes, orgsRes, connectorsRes, logsRes, settingsRes] =
      await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('organization_members').select('user_id, org_id'),
        supabase.from('organizations').select('id, name'),
        supabase.from('connectors').select('id, status'),
        supabase
          .from('sync_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      ]);

    const wsCounts = new Map<string, number>();
    (membershipsRes.data ?? []).forEach((row: { user_id: string }) => {
      wsCounts.set(row.user_id, (wsCounts.get(row.user_id) ?? 0) + 1);
    });

    const mappedUsers: AdminUserRow[] = ((profilesRes.data ?? []) as Profile[]).map((p) => ({
      ...p,
      status: p.status ?? 'active',
      workspace_count: wsCounts.get(p.id) ?? 0,
    }));
    setUsers(mappedUsers);

    const namesMap = new Map<string, string>();
    (orgsRes.data ?? []).forEach((org: { id: string; name: string }) => {
      namesMap.set(org.id, org.name);
    });
    setOrgNames(namesMap);
    setOrgCount((orgsRes.data ?? []).length);

    setActiveConnectorsCount(
      (connectorsRes.data ?? []).filter((c: { status: string }) => c.status === 'active').length
    );

    setSyncLogs((logsRes.data ?? []) as SyncLog[]);

    if (settingsRes.data) {
      const cfg = settingsRes.data as AppSettings;
      setEnabledConnectors(cfg.enabled_connectors ?? []);
      setDefaultIntervalSec(cfg.connector_defaults?.default_sync_interval_sec ?? 900);
      setMaxRequestsPerMin(cfg.connector_defaults?.max_requests_per_min ?? 60);
      setMaxRetries(cfg.connector_defaults?.max_retries ?? 3);
      setAiProvider(cfg.active_ai_provider ?? 'none');
      setAiModel(cfg.active_ai_model ?? '');
      setLatestVersion(cfg.latest_desktop_version ?? '0.1.0');
      setDownloadUrl(cfg.download_url ?? '');
      setAllowPublicSignup(cfg.feature_flags?.allow_public_signup ?? true);
      setMaintenanceMode(Boolean(cfg.maintenance_mode));
    }

    setLoading(false);
  }, [isSuperAdmin]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  // Real-time stream of ALL sync_logs across all tenants for super_admin
  useEffect(() => {
    if (!isSuperAdmin) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel('super-admin-sync-logs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sync_logs' }, () => {
        loadAdminData();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isSuperAdmin, loadAdminData]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((row) => {
      if (roleFilter !== 'all' && row.role !== roleFilter) return false;
      if (statusFilter !== 'all' && (row.status ?? 'active') !== statusFilter) return false;
      if (q) {
        const hay = `${row.full_name} ${row.email}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roleFilter, statusFilter, userSearch, users]);

  const filteredLogs = useMemo(() => {
    if (logStatusFilter === 'all') return syncLogs;
    return syncLogs.filter((log) => log.status === logStatusFilter);
  }, [logStatusFilter, syncLogs]);

  const failedSyncsCount = useMemo(
    () => syncLogs.filter((log) => log.status === 'failed').length,
    [syncLogs]
  );

  async function updateUserAccount(
    targetUserId: string,
    patch: { role?: UserRole; status?: 'active' | 'suspended' }
  ) {
    setError(null);
    if (targetUserId === user?.id) {
      if (patch.role && patch.role !== 'super_admin') return;
      if (patch.status === 'suspended') return;
    }

    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/v1/admin/users/${targetUserId}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          await loadAdminData();
          return;
        }
      }
    } catch {
      // Fall back to RLS-protected direct Supabase update
    }

    const supabase = getSupabaseClient();
    const { error: updateErr } = await supabase
      .from('profiles')
      .update(patch)
      .eq('id', targetUserId);
    if (updateErr) {
      setError(updateErr.message);
      return;
    }
    await loadAdminData();
  }

  function toggleConnectorEnabled(providerId: string) {
    setEnabledConnectors((prev) =>
      prev.includes(providerId) ? prev.filter((item) => item !== providerId) : [...prev, providerId]
    );
  }

  async function savePlatformSettings(e?: FormEvent) {
    if (e) e.preventDefault();
    setSavingSettings(true);
    setSavedBanner(false);
    setError(null);

    const payload = {
      enabled_connectors: enabledConnectors,
      connector_defaults: {
        default_sync_interval_sec: Math.max(60, Number(defaultIntervalSec) || 900),
        max_requests_per_min: Math.max(1, Number(maxRequestsPerMin) || 60),
        max_retries: Math.max(0, Number(maxRetries) || 3),
      },
      active_ai_provider: aiProvider,
      active_ai_model: aiModel.trim(),
      latest_desktop_version: latestVersion.trim() || '0.1.0',
      download_url: downloadUrl.trim(),
      maintenance_mode: maintenanceMode,
      feature_flags: {
        ai_assistant: aiProvider !== 'none',
        connector_sync: true,
        allow_public_signup: allowPublicSignup,
        desktop_auto_update_check: true,
      },
    };

    try {
      let updatedViaApi = false;
      try {
        if (session?.access_token) {
          const res = await fetch(`${API_BASE_URL}/api/v1/admin/settings`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          });
          if (res.ok) updatedViaApi = true;
        }
      } catch {
        updatedViaApi = false;
      }

      if (!updatedViaApi) {
        const supabase = getSupabaseClient();
        const { error: dbError } = await supabase
          .from('app_settings')
          .update({ ...payload, updated_by: user?.id })
          .eq('id', 1);
        if (dbError) {
          setError(dbError.message);
          return;
        }
      }

      setSavedBanner(true);
      window.setTimeout(() => setSavedBanner(false), 2000);
      await loadAdminData();
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleRetrySync(log: SyncLog) {
    setRetryingLogId(log.id);
    setError(null);
    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/v1/admin/sync-logs/${log.id}/retry`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (res.ok) {
          await loadAdminData();
          return;
        }
        const errBody = await res.json().catch(() => ({}));
        setError(errBody.detail || 'Retry failed.');
      } else {
        setError('FastAPI backend authentication required to retry sync.');
      }
    } catch {
      setError('FastAPI backend is unreachable — start /services/api to execute retries.');
    } finally {
      setRetryingLogId(null);
    }
  }

  // Strict frontend route gate for non-super-admins
  if (!isSuperAdmin) {
    return (
      <div className="mx-auto max-w-md py-16">
        <div className="pm-card p-8 text-center space-y-4">
          <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface-subtle text-ink">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-ink">{t.admin.restrictedTitle}</h1>
            <p className="text-sm text-ink-muted">{t.admin.restrictedBody}</p>
          </div>
          <Link href="/dashboard" className="pm-btn-primary w-full">
            {t.admin.backToDashboard}
          </Link>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof Users }> = [
    { id: 'users', label: t.admin.tabs.users, icon: Users },
    { id: 'connectors', label: t.admin.tabs.connectors, icon: Plug },
    { id: 'health', label: t.admin.tabs.health, icon: Activity },
    { id: 'platform', label: t.admin.tabs.platform, icon: Settings2 },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t.admin.title}</h1>
          <p className="text-sm text-ink-muted">{t.admin.subtitle}</p>
        </div>
        <span className="pm-badge font-mono text-[10px]">role: super_admin</span>
      </div>

      {/* KPI Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.admin.stats.totalUsers}</p>
          <p className="mt-2 text-2xl font-semibold text-ink">{users.length}</p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.admin.stats.totalWorkspaces}</p>
          <p className="mt-2 text-2xl font-semibold text-ink">{orgCount}</p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.admin.stats.activeConnectors}</p>
          <p className="mt-2 text-2xl font-semibold text-ink">{activeConnectorsCount}</p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.admin.stats.failedSyncs}</p>
          <p className="mt-2 text-2xl font-semibold text-ink">{failedSyncsCount}</p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-line-strong bg-surface-subtle px-4 py-2.5 text-xs text-ink"
        >
          {error}
        </div>
      )}

      {/* Module Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-accent text-accent-fg'
                  : 'border border-line bg-surface text-ink-muted hover:text-ink'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="pm-card p-10 text-center text-sm text-ink-subtle">{t.common.loading}</div>
      ) : activeTab === 'users' ? (
        /* Module 1: Users & Workspaces */
        <div className="pm-card">
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={t.admin.users.searchPlaceholder}
                className="pm-input h-8 ps-8 text-xs"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.admin.users.allRoles}</option>
              <option value="super_admin">super_admin</option>
              <option value="admin">admin</option>
              <option value="member">member</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.admin.users.allStatuses}</option>
              <option value="active">{t.admin.users.active}</option>
              <option value="suspended">{t.admin.users.suspended}</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            {filteredUsers.length === 0 ? (
              <div className="p-10 text-center text-sm text-ink-subtle">{t.admin.users.empty}</div>
            ) : (
              <table className="w-full text-start text-sm">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-xs font-medium text-ink-subtle">
                    <th className="px-4 py-3 text-start">{t.admin.users.userCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.users.roleCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.users.statusCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.users.workspacesCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.users.joinedCol}</th>
                    <th className="px-4 py-3 text-end" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredUsers.map((row) => {
                    const isSelf = row.id === user?.id;
                    const accountStatus = row.status ?? 'active';
                    return (
                      <tr key={row.id} className="hover:bg-surface-subtle/60">
                        <td className="px-4 py-3">
                          <p className="text-sm font-medium text-ink">
                            {row.full_name || row.email}
                          </p>
                          <p className="text-xs text-ink-subtle">{row.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={row.role}
                            disabled={isSelf}
                            onChange={(e) =>
                              updateUserAccount(row.id, { role: e.target.value as UserRole })
                            }
                            className="pm-input h-7 w-auto py-0.5 font-mono text-xs"
                          >
                            <option value="super_admin">super_admin</option>
                            <option value="admin">admin</option>
                            <option value="member">member</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <span className="pm-badge py-0.5 text-[11px]">
                            {accountStatus === 'active'
                              ? t.admin.users.active
                              : t.admin.users.suspended}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-ink-muted">
                          {row.workspace_count}
                        </td>
                        <td className="px-4 py-3 text-xs text-ink-subtle">
                          {formatRelativeDate(row.created_at, lang)}
                        </td>
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() =>
                              updateUserAccount(row.id, {
                                status: accountStatus === 'active' ? 'suspended' : 'active',
                              })
                            }
                            className="pm-btn-secondary h-7 px-2.5 text-xs"
                          >
                            {accountStatus === 'active'
                              ? t.admin.users.suspend
                              : t.admin.users.activate}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : activeTab === 'connectors' ? (
        /* Module 2: Global Connectors Control */
        <form onSubmit={savePlatformSettings} className="space-y-5">
          <div className="pm-card p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">{t.admin.connectors.title}</h2>
              <p className="text-xs text-ink-muted">{t.admin.connectors.subtitle}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {CONNECTOR_CATALOG.map((item) => {
                const isEnabled = enabledConnectors.includes(item.id);
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface-subtle p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{item.name}</p>
                      <p className="font-mono text-[10px] text-ink-subtle">{item.provider}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleConnectorEnabled(item.id)}
                      className={cn(
                        'shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                        isEnabled
                          ? 'border-accent bg-accent text-accent-fg'
                          : 'border-line-strong bg-surface text-ink-muted'
                      )}
                    >
                      {isEnabled ? t.admin.connectors.enabled : t.admin.connectors.disabled}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pm-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">{t.admin.connectors.defaultsTitle}</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.connectors.defaultInterval}
                </label>
                <input
                  type="number"
                  min={60}
                  max={86400}
                  value={defaultIntervalSec}
                  onChange={(e) => setDefaultIntervalSec(Number(e.target.value))}
                  className="pm-input"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.connectors.maxReqPerMin}
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={maxRequestsPerMin}
                  onChange={(e) => setMaxRequestsPerMin(Number(e.target.value))}
                  className="pm-input"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.connectors.maxRetries}
                </label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(Number(e.target.value))}
                  className="pm-input"
                  dir="ltr"
                />
              </div>
            </div>

            <button type="submit" disabled={savingSettings} className="pm-btn-primary">
              {savingSettings ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : savedBanner ? (
                <Check className="h-4 w-4" />
              ) : null}
              <span>
                {savingSettings
                  ? t.common.saving
                  : savedBanner
                  ? t.common.saved
                  : t.admin.connectors.savePolicies}
              </span>
            </button>
          </div>
        </form>
      ) : activeTab === 'health' ? (
        /* Module 3: Real-time Global Sync Logs Monitor */
        <div className="pm-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">{t.admin.health.title}</h2>
              <p className="text-xs text-ink-muted">{t.admin.health.subtitle}</p>
            </div>
            <select
              value={logStatusFilter}
              onChange={(e) => setLogStatusFilter(e.target.value)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.admin.health.allStatuses}</option>
              <option value="failed">{t.connectors.syncStatus.failed}</option>
              <option value="success">{t.connectors.syncStatus.success}</option>
              <option value="partial">{t.connectors.syncStatus.partial}</option>
              <option value="running">{t.connectors.syncStatus.running}</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            {filteredLogs.length === 0 ? (
              <div className="p-10 text-center text-sm text-ink-subtle">{t.admin.health.empty}</div>
            ) : (
              <table className="w-full text-start text-sm">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-xs font-medium text-ink-subtle">
                    <th className="px-4 py-3 text-start">{t.admin.health.statusCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.health.orgCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.health.connectorCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.health.itemsCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.health.errorCol}</th>
                    <th className="px-4 py-3 text-start">{t.admin.health.timeCol}</th>
                    <th className="px-4 py-3 text-end" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-subtle/60">
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'pm-badge py-0.5 text-[11px]',
                            log.status === 'failed' && 'border-line-strong text-ink font-semibold'
                          )}
                        >
                          {t.connectors.syncStatus[log.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-muted">
                        {orgNames.get(log.org_id) ?? log.org_id.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink-subtle">
                        {log.connector_id.slice(0, 8)}…
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink">{log.items_synced}</td>
                      <td className="max-w-xs px-4 py-3">
                        {log.error_message ? (
                          <p className="truncate font-mono text-[11px] text-ink-muted" title={log.error_message}>
                            {log.error_message}
                          </p>
                        ) : (
                          <span className="text-xs text-ink-subtle">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-subtle whitespace-nowrap">
                        {formatDateTime(log.created_at, lang)}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {log.status === 'failed' && (
                          <button
                            type="button"
                            disabled={retryingLogId === log.id}
                            onClick={() => handleRetrySync(log)}
                            className="pm-btn-secondary h-7 px-2.5 text-xs whitespace-nowrap"
                          >
                            <RefreshCw
                              className={cn('h-3 w-3', retryingLogId === log.id && 'animate-spin')}
                            />
                            <span>
                              {retryingLogId === log.id
                                ? t.admin.health.retrying
                                : t.admin.health.retrySync}
                            </span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        /* Module 4: AI & Platform Settings */
        <form onSubmit={savePlatformSettings} className="space-y-5">
          <div className="pm-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">{t.admin.platform.aiSection}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.platform.aiProvider}
                </label>
                <select
                  value={aiProvider}
                  onChange={(e) => setAiProvider(e.target.value)}
                  className="pm-input"
                >
                  {AI_PROVIDERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.platform.aiModel}
                </label>
                <input
                  type="text"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder={t.admin.platform.aiModelPlaceholder}
                  className="pm-input font-mono text-xs"
                  dir="ltr"
                />
              </div>
            </div>
          </div>

          <div className="pm-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">{t.admin.platform.desktopSection}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.platform.latestVersion}
                </label>
                <input
                  type="text"
                  value={latestVersion}
                  onChange={(e) => setLatestVersion(e.target.value)}
                  placeholder="0.2.0"
                  className="pm-input font-mono text-xs"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink-muted">
                  {t.admin.platform.downloadUrl}
                </label>
                <input
                  type="url"
                  value={downloadUrl}
                  onChange={(e) => setDownloadUrl(e.target.value)}
                  placeholder="https://github.com/org/pmfetoai/releases/download/v0.2.0/pmfetoai-setup.exe"
                  className="pm-input font-mono text-xs"
                  dir="ltr"
                />
              </div>
            </div>
          </div>

          <div className="pm-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">{t.admin.platform.registrationSection}</h2>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-subtle p-3.5">
              <div>
                <p className="text-sm font-medium text-ink">{t.admin.platform.publicSignupLabel}</p>
                <p className="text-xs text-ink-muted">
                  {allowPublicSignup
                    ? t.admin.platform.publicSignupOpen
                    : t.admin.platform.publicSignupClosed}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAllowPublicSignup((prev) => !prev)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  allowPublicSignup
                    ? 'border-accent bg-accent text-accent-fg'
                    : 'border-line-strong bg-surface text-ink-muted'
                )}
              >
                {allowPublicSignup
                  ? t.admin.platform.publicSignupOpen
                  : t.admin.platform.publicSignupClosed}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-subtle p-3.5">
              <p className="text-sm font-medium text-ink">{t.admin.platform.maintenanceLabel}</p>
              <button
                type="button"
                onClick={() => setMaintenanceMode((prev) => !prev)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  maintenanceMode
                    ? 'border-accent bg-accent text-accent-fg'
                    : 'border-line-strong bg-surface text-ink-muted'
                )}
              >
                {maintenanceMode ? t.settings.yes : t.settings.no}
              </button>
            </div>

            <div>
              <button type="submit" disabled={savingSettings} className="pm-btn-primary">
                {savingSettings ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : savedBanner ? (
                  <Check className="h-4 w-4" />
                ) : null}
                <span>
                  {savingSettings
                    ? t.common.saving
                    : savedBanner
                    ? t.common.saved
                    : t.admin.platform.saveSettings}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
