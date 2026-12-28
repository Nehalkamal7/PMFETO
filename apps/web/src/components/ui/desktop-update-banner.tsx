'use client';

import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { isNewerVersion } from '@/lib/connector-catalog';
import type { AppSettings } from '@/lib/types';

const CURRENT_APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.1.0';
const DISMISS_STORAGE_KEY = 'pmfetoai-dismissed-update';

export function DesktopUpdateBanner() {
  const { t } = useI18n();
  const { configured, user } = useAuth();
  const [updateInfo, setUpdateInfo] = useState<{ version: string; downloadUrl: string } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!configured || !user) return;
    let active = true;

    async function checkVersion() {
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('app_settings')
        .select('latest_desktop_version, download_url')
        .eq('id', 1)
        .maybeSingle();

      if (!active || !data) return;
      const settings = data as Pick<AppSettings, 'latest_desktop_version' | 'download_url'>;
      const latest = settings.latest_desktop_version?.trim();
      const downloadUrl = settings.download_url?.trim();

      if (!latest || !isNewerVersion(latest, CURRENT_APP_VERSION)) return;

      try {
        if (window.localStorage.getItem(DISMISS_STORAGE_KEY) === latest) {
          return;
        }
      } catch {
        // Ignore storage access errors
      }

      setUpdateInfo({
        version: latest,
        downloadUrl: downloadUrl || '#',
      });
    }

    checkVersion();
    return () => {
      active = false;
    };
  }, [configured, user]);

  function handleDismiss() {
    if (updateInfo) {
      try {
        window.localStorage.setItem(DISMISS_STORAGE_KEY, updateInfo.version);
      } catch {
        // Ignore storage access errors
      }
    }
    setDismissed(true);
  }

  if (!updateInfo || dismissed) return null;

  return (
    <div
      role="status"
      className="border-b border-line bg-surface-subtle px-4 py-2 text-xs text-ink sm:px-6"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Download className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <span className="font-medium">{t.updateBanner.title}</span>
          <span className="text-ink-muted">
            {t.updateBanner.body.replace('{version}', updateInfo.version)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {updateInfo.downloadUrl !== '#' && (
            <a
              href={updateInfo.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pm-btn-primary h-7 px-3 text-[11px]"
            >
              <Download className="h-3 w-3" />
              <span>{t.updateBanner.download}</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t.updateBanner.dismiss}
            className="pm-btn-ghost h-7 w-7 p-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
