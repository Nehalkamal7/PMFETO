'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '@/components/providers/auth-provider';
import { API_BASE_URL, getSupabaseClient } from '@/lib/supabase/client';
import { isWithinWorkingHours, sendDesktopNotification } from '@/lib/notifications';
import type { ActiveThread, BriefingSettings } from '@/lib/types';

interface BriefingContextValue {
  briefingEnabled: boolean;
  briefingSettings: BriefingSettings | null;
  overdueThreadCount: number;
  loading: boolean;
  refreshBriefingSettings: () => Promise<void>;
}

const BriefingContext = createContext<BriefingContextValue | null>(null);

const SLA_POLL_MS = 5 * 60 * 1000; // Check every 5 minutes only when opted in

export function BriefingProvider({ children }: { children: ReactNode }) {
  const { activeOrg, configured, session, user } = useAuth();
  const [settings, setSettings] = useState<BriefingSettings | null>(null);
  const [overdueThreadCount, setOverdueThreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const notifiedKeysRef = useRef<Set<string>>(new Set());

  const refreshBriefingSettings = useCallback(async () => {
    if (!configured || !user || !activeOrg) {
      setSettings(null);
      setOverdueThreadCount(0);
      return;
    }

    setLoading(true);
    try {
      // Never select encrypted_api_key from Supabase on the client
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('workspace_briefing_settings')
        .select(
          'id, org_id, user_id, is_enabled, ai_provider, model_name, key_last4, is_key_valid, timezone, work_days, work_start_time, work_end_time, reply_sla_minutes, updated_at'
        )
        .eq('org_id', activeOrg.id)
        .eq('user_id', user.id)
        .maybeSingle();

      if (data) {
        const row = data as Omit<BriefingSettings, 'has_api_key'>;
        setSettings({
          ...row,
          has_api_key: Boolean(row.key_last4),
          work_start_time: String(row.work_start_time || '09:00').slice(0, 5),
          work_end_time: String(row.work_end_time || '17:00').slice(0, 5),
        });
      } else {
        setSettings(null);
        setOverdueThreadCount(0);
      }
    } finally {
      setLoading(false);
    }
  }, [activeOrg, configured, user]);

  useEffect(() => {
    refreshBriefingSettings();
  }, [refreshBriefingSettings]);

  // Optional SLA desktop notification watcher (runs ONLY when is_enabled === true)
  useEffect(() => {
    if (!settings?.is_enabled || !activeOrg || !session?.access_token) {
      setOverdueThreadCount(0);
      return;
    }

    let cancelled = false;

    async function checkSla() {
      if (!settings || !activeOrg || !session?.access_token) return;
      const inHours = isWithinWorkingHours(
        settings.timezone,
        settings.work_days,
        settings.work_start_time,
        settings.work_end_time
      );
      if (!inHours) return;

      try {
        const res = await fetch(`${API_BASE_URL}/api/briefing/today?org_id=${activeOrg.id}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { threads?: ActiveThread[] };
        const threads = data.threads ?? [];
        const overdue = threads.filter((t) => t.is_sla_overdue);
        setOverdueThreadCount(overdue.length);

        for (const thread of overdue) {
          const alertKey = `${thread.thread_key}:${thread.latest_at ?? ''}`;
          if (notifiedKeysRef.current.has(alertKey)) continue;
          notifiedKeysRef.current.add(alertKey);
          await sendDesktopNotification(
            `pmfetoai · SLA overdue (${thread.thread_name})`,
            `${thread.latest_title} (+${thread.overdue_minutes}m past ${settings.reply_sla_minutes}m SLA)`
          );
        }
      } catch {
        // Silent failure: optional module must never interrupt the core app
      }
    }

    checkSla();
    const timer = window.setInterval(checkSla, SLA_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeOrg, session?.access_token, settings]);

  const value = useMemo<BriefingContextValue>(
    () => ({
      briefingEnabled: Boolean(settings?.is_enabled),
      briefingSettings: settings,
      overdueThreadCount,
      loading,
      refreshBriefingSettings,
    }),
    [loading, overdueThreadCount, refreshBriefingSettings, settings]
  );

  return <BriefingContext.Provider value={value}>{children}</BriefingContext.Provider>;
}

export function useBriefing(): BriefingContextValue {
  const ctx = useContext(BriefingContext);
  if (!ctx) {
    throw new Error('useBriefing must be used within BriefingProvider');
  }
  return ctx;
}
