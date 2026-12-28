'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Check, CheckCircle2, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useBriefing } from '@/components/providers/briefing-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { API_BASE_URL, getSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const WEEKDAYS_EN = [
  { idx: 0, label: 'Sun' },
  { idx: 1, label: 'Mon' },
  { idx: 2, label: 'Tue' },
  { idx: 3, label: 'Wed' },
  { idx: 4, label: 'Thu' },
  { idx: 5, label: 'Fri' },
  { idx: 6, label: 'Sat' },
];

const WEEKDAYS_AR = [
  { idx: 0, label: 'أحد' },
  { idx: 1, label: 'إثن' },
  { idx: 2, label: 'ثلا' },
  { idx: 3, label: 'أرب' },
  { idx: 4, label: 'خمي' },
  { idx: 5, label: 'جمع' },
  { idx: 6, label: 'سبت' },
];

export function BriefingSettingsPanel() {
  const { activeOrg, session, user } = useAuth();
  const { briefingSettings, refreshBriefingSettings } = useBriefing();
  const { t, lang } = useI18n();

  const browserTz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      : 'UTC';

  const [isEnabled, setIsEnabled] = useState(false);
  const [modelName, setModelName] = useState('gemini-2.5-flash');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [timezone, setTimezone] = useState(browserTz);
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [slaMinutes, setSlaMinutes] = useState(30);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removingKey, setRemovingKey] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!briefingSettings) {
      setIsEnabled(false);
      setModelName('gemini-2.5-flash');
      setTimezone(browserTz);
      setWorkDays([1, 2, 3, 4, 5]);
      setStartTime('09:00');
      setEndTime('17:00');
      setSlaMinutes(30);
      return;
    }
    setIsEnabled(Boolean(briefingSettings.is_enabled));
    setModelName(briefingSettings.model_name || 'gemini-2.5-flash');
    setTimezone(briefingSettings.timezone || browserTz);
    setWorkDays(briefingSettings.work_days?.length ? briefingSettings.work_days : [1, 2, 3, 4, 5]);
    setStartTime(briefingSettings.work_start_time || '09:00');
    setEndTime(briefingSettings.work_end_time || '17:00');
    setSlaMinutes(briefingSettings.reply_sla_minutes || 30);
  }, [briefingSettings, browserTz]);

  function toggleWorkDay(idx: number) {
    setWorkDays((prev) =>
      prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  }

  async function saveViaSupabaseFallback(patch: Record<string, unknown>) {
    if (!activeOrg || !user) return;
    const supabase = getSupabaseClient();
    if (briefingSettings?.id) {
      const { error } = await supabase
        .from('workspace_briefing_settings')
        .update(patch)
        .eq('id', briefingSettings.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await supabase.from('workspace_briefing_settings').insert({
        org_id: activeOrg.id,
        user_id: user.id,
        ...patch,
      });
      if (error) throw new Error(error.message);
    }
  }

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeOrg || !user) return;
    setSaving(true);
    setSaved(false);
    setFeedback(null);

    const basePayload = {
      org_id: activeOrg.id,
      is_enabled: isEnabled,
      ai_provider: 'gemini_studio',
      model_name: modelName.trim() || 'gemini-2.5-flash',
      timezone: timezone.trim() || 'UTC',
      work_days: workDays,
      work_start_time: startTime,
      work_end_time: endTime,
      reply_sla_minutes: Math.max(5, Math.min(1440, Number(slaMinutes) || 30)),
    };

    try {
      let savedViaApi = false;
      try {
        if (session?.access_token) {
          const res = await fetch(`${API_BASE_URL}/api/briefing/settings`, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ...basePayload,
              ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
            }),
          });
          if (res.ok) {
            savedViaApi = true;
            setApiKeyInput('');
          } else {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Could not save briefing settings.');
          }
        }
      } catch (err) {
        // Only fall back to Supabase if no new API key needed server-side Fernet encryption
        if (apiKeyInput.trim()) {
          setFeedback({
            ok: false,
            message:
              err instanceof Error
                ? `${err.message} (FastAPI is required to encrypt API keys with Fernet.)`
                : 'Start FastAPI backend to encrypt and store your API key securely.',
          });
          return;
        }
      }

      if (!savedViaApi) {
        const { org_id: _org, ...dbPatch } = basePayload;
        void _org;
        await saveViaSupabaseFallback(dbPatch);
      }

      await refreshBriefingSettings();
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestKey() {
    if (!activeOrg || !session?.access_token) {
      setFeedback({ ok: false, message: 'FastAPI backend authentication is required to test the key.' });
      return;
    }
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/briefing/test-key`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          org_id: activeOrg.id,
          api_key: apiKeyInput.trim() || undefined,
          model_name: modelName.trim() || 'gemini-2.5-flash',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, message: data.detail || 'Key validation failed.' });
      } else {
        setFeedback({ ok: Boolean(data.ok), message: String(data.message || 'Done') });
        await refreshBriefingSettings();
      }
    } catch {
      setFeedback({ ok: false, message: 'FastAPI backend is unreachable at ' + API_BASE_URL });
    } finally {
      setTesting(false);
    }
  }

  async function handleRemoveKey() {
    if (!activeOrg || !user) return;
    setRemovingKey(true);
    setFeedback(null);
    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/briefing/settings`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ org_id: activeOrg.id, remove_api_key: true }),
        });
        if (!res.ok) {
          throw new Error('Could not remove API key via FastAPI.');
        }
      } else {
        await saveViaSupabaseFallback({ encrypted_api_key: '', key_last4: '', is_key_valid: false });
      }
      setApiKeyInput('');
      await refreshBriefingSettings();
      setFeedback({ ok: true, message: 'API key removed.' });
    } catch (err) {
      setFeedback({ ok: false, message: err instanceof Error ? err.message : 'Failed to remove key.' });
    } finally {
      setRemovingKey(false);
    }
  }

  const weekdays = lang === 'ar' ? WEEKDAYS_AR : WEEKDAYS_EN;

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Main Opt-in Toggle */}
      <div className="pm-card p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-ink">{t.briefing.sectionTitle}</h2>
            <p className="text-xs text-ink-muted">{t.briefing.sectionSubtitle}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isEnabled}
            onClick={() => setIsEnabled((prev) => !prev)}
            className={cn(
              'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors',
              isEnabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-subtle'
            )}
          >
            <span
              className={cn(
                'pointer-events-none inline-block h-5 w-5 transform rounded-full transition-transform',
                isEnabled
                  ? 'translate-x-5 bg-accent-fg rtl:-translate-x-5'
                  : 'translate-x-0 bg-ink-muted'
              )}
            />
          </button>
        </div>
        <p className="text-[11px] text-ink-subtle">{t.briefing.enableHint}</p>
      </div>

      {/* BYOK Google AI Studio Key */}
      <div className="pm-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-ink-muted" />
            <h3 className="text-sm font-semibold text-ink">{t.briefing.byokLabel}</h3>
          </div>
          {briefingSettings?.has_api_key && (
            <div className="flex items-center gap-1.5">
              <span className="pm-badge font-mono text-[10px]">
                ••••{briefingSettings.key_last4}
              </span>
              <span className="pm-badge text-[10px]">
                {briefingSettings.is_key_valid
                  ? t.briefing.keyValidBadge
                  : t.briefing.keyInvalidBadge}
              </span>
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1 sm:col-span-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                briefingSettings?.has_api_key
                  ? `••••${briefingSettings.key_last4} (${t.briefing.keySavedBadge})`
                  : t.briefing.byokPlaceholder
              }
              className="pm-input font-mono text-xs"
              dir="ltr"
              autoComplete="off"
            />
            <p className="text-[11px] text-ink-subtle">{t.briefing.byokHint}</p>
          </div>
          <div className="space-y-1">
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="gemini-2.5-flash"
              aria-label={t.briefing.modelLabel}
              className="pm-input font-mono text-xs"
              dir="ltr"
            />
            <p className="text-[11px] text-ink-subtle">{t.briefing.modelLabel}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testing || (!apiKeyInput.trim() && !briefingSettings?.has_api_key)}
            onClick={handleTestKey}
            className="pm-btn-secondary h-8 px-3 text-xs"
          >
            {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{testing ? t.briefing.testingKey : t.briefing.testKey}</span>
          </button>

          {briefingSettings?.has_api_key && (
            <button
              type="button"
              disabled={removingKey}
              onClick={handleRemoveKey}
              className="pm-btn-ghost h-8 px-2.5 text-xs text-ink-subtle hover:text-ink"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.briefing.removeKey}</span>
            </button>
          )}
        </div>

        {feedback && (
          <div className="flex items-start gap-2 rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
            {feedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>

      {/* Working Hours & SLA Alerts */}
      <div className="pm-card p-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1 sm:col-span-2">
            <label className="block text-xs font-medium text-ink-muted">
              {t.briefing.timezoneLabel}
            </label>
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Africa/Cairo"
              className="pm-input font-mono text-xs"
              dir="ltr"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-muted">
              {t.briefing.startTimeLabel}
            </label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="pm-input text-xs"
              dir="ltr"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-muted">
              {t.briefing.endTimeLabel}
            </label>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="pm-input text-xs"
              dir="ltr"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-muted">
              {t.briefing.workDaysLabel}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {weekdays.map((day) => {
                const selected = workDays.includes(day.idx);
                return (
                  <button
                    key={day.idx}
                    type="button"
                    onClick={() => toggleWorkDay(day.idx)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      selected
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-line bg-surface-subtle text-ink-muted hover:text-ink'
                    )}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-ink-muted">
              {t.briefing.slaLabel}
            </label>
            <input
              type="number"
              min={5}
              max={1440}
              value={slaMinutes}
              onChange={(e) => setSlaMinutes(Number(e.target.value))}
              className="pm-input w-36 text-xs"
              dir="ltr"
            />
          </div>
        </div>

        <div className="pt-1">
          <button type="submit" disabled={saving} className="pm-btn-primary">
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : saved ? (
              <Check className="h-4 w-4" />
            ) : null}
            <span>
              {saving ? t.common.saving : saved ? t.common.saved : t.briefing.saveKey}
            </span>
          </button>
        </div>
      </div>
    </form>
  );
}
