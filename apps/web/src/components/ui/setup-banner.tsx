'use client';

import { Info } from 'lucide-react';
import { useI18n } from '@/components/providers/i18n-provider';

export function SetupBanner() {
  const { t } = useI18n();

  return (
    <div className="rounded-xl border border-line-strong bg-surface-subtle p-4 text-sm">
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
        <div className="space-y-1">
          <p className="font-medium text-ink">{t.common.setupRequiredTitle}</p>
          <p className="text-xs leading-relaxed text-ink-muted">
            {t.common.setupRequiredBody}
          </p>
        </div>
      </div>
    </div>
  );
}
