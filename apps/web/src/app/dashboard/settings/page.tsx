'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { BriefingSettingsPanel } from '@/components/settings/briefing-settings-panel';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { AppSettings, Lang } from '@/lib/types';

export default function SettingsPage() {
  const { user, profile, activeOrg, refreshProfile, updatePreferredLang } = useAuth();
  const { t, lang } = useI18n();

  const [activeTab, setActiveTab] = useState<'general' | 'briefing'>('general');
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [selectedLang, setSelectedLang] = useState<Lang>(profile?.preferred_lang ?? lang);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    setFullName(profile?.full_name ?? '');
    setSelectedLang(profile?.preferred_lang ?? lang);
  }, [lang, profile]);

  useEffect(() => {
    async function loadAppSettings() {
      const supabase = getSupabaseClient();
      const { data } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle();
      if (data) setAppSettings(data as AppSettings);
    }
    loadAppSettings();
  }, []);

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setSaved(false);
    try {
      const supabase = getSupabaseClient();
      await supabase
        .from('profiles')
        .update({ full_name: fullName.trim(), preferred_lang: selectedLang })
        .eq('id', user.id);
      await updatePreferredLang(selectedLang);
      await refreshProfile();
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{t.settings.title}</h1>
        <p className="text-sm text-ink-muted">{t.settings.subtitle}</p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={cn(
            'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'general'
              ? 'bg-accent text-accent-fg'
              : 'border border-line bg-surface text-ink-muted hover:text-ink'
          )}
        >
          {t.settings.tabGeneral}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('briefing')}
          className={cn(
            'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'briefing'
              ? 'bg-accent text-accent-fg'
              : 'border border-line bg-surface text-ink-muted hover:text-ink'
          )}
        >
          {t.settings.tabBriefing}
        </button>
      </div>

      {activeTab === 'briefing' ? (
        <BriefingSettingsPanel />
      ) : (
        <>
          <form onSubmit={handleSave} className="pm-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">{t.settings.profileSection}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="settings-name" className="block text-xs font-medium text-ink-muted">
                  {t.settings.fullName}
                </label>
                <input
                  id="settings-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="pm-input"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="settings-email" className="block text-xs font-medium text-ink-muted">
                  {t.settings.email}
                </label>
                <input
                  id="settings-email"
                  type="email"
                  value={user?.email ?? ''}
                  disabled
                  className="pm-input"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="settings-role" className="block text-xs font-medium text-ink-muted">
                  {t.settings.role}
                </label>
                <input
                  id="settings-role"
                  type="text"
                  value={profile?.role ?? 'member'}
                  disabled
                  className="pm-input font-mono text-xs"
                  dir="ltr"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="settings-lang" className="block text-xs font-medium text-ink-muted">
                  {t.settings.preferredLang}
                </label>
                <select
                  id="settings-lang"
                  value={selectedLang}
                  onChange={(e) => setSelectedLang(e.target.value as Lang)}
                  className="pm-input"
                >
                  <option value="en">English (LTR)</option>
                  <option value="ar">العربية (RTL)</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={saving} className="pm-btn-primary">
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : saved ? (
                  <Check className="h-4 w-4" />
                ) : null}
                <span>{saving ? t.common.saving : saved ? t.common.saved : t.common.save}</span>
              </button>
            </div>
          </form>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="pm-card p-5 space-y-3">
              <h2 className="text-sm font-semibold text-ink">{t.settings.workspaceSection}</h2>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.workspaceName}</dt>
                  <dd className="font-medium text-ink">{activeOrg?.name}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.workspaceSlug}</dt>
                  <dd className="font-mono text-ink-muted">{activeOrg?.slug}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.planTier}</dt>
                  <dd className="pm-badge py-0">{t.common.freeTier}</dd>
                </div>
              </dl>
            </div>

            <div className="pm-card p-5 space-y-3">
              <h2 className="text-sm font-semibold text-ink">{t.settings.appSection}</h2>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.desktopVersion}</dt>
                  <dd className="font-mono text-ink">
                    {appSettings?.latest_desktop_version ?? '0.1.0'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.aiProvider}</dt>
                  <dd className="font-mono text-ink-muted">
                    {appSettings?.active_ai_provider ?? 'none'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.maintenanceMode}</dt>
                  <dd className="text-ink-muted">
                    {appSettings?.maintenance_mode ? t.settings.yes : t.settings.no}
                  </dd>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-ink-subtle">{t.settings.enabledConnectors}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {(appSettings?.enabled_connectors ?? []).map((item) => (
                      <span key={item} className="pm-badge py-0 font-mono text-[10px]">
                        {item}
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
