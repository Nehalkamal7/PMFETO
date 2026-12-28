'use client';

import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { cn } from '@/lib/utils';

export function LanguageSwitcher({ className }: { className?: string }) {
  const { lang } = useI18n();
  const { updatePreferredLang } = useAuth();

  return (
    <div
      role="group"
      aria-label="Language"
      className={cn(
        'inline-flex h-8 items-center rounded-lg border border-line bg-surface p-0.5 text-xs font-medium',
        className
      )}
    >
      <button
        type="button"
        onClick={() => updatePreferredLang('en')}
        className={cn(
          'rounded-md px-2 py-1 transition-colors',
          lang === 'en'
            ? 'bg-accent text-accent-fg'
            : 'text-ink-muted hover:text-ink'
        )}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => updatePreferredLang('ar')}
        className={cn(
          'rounded-md px-2 py-1 transition-colors',
          lang === 'ar'
            ? 'bg-accent text-accent-fg'
            : 'text-ink-muted hover:text-ink'
        )}
      >
        عربي
      </button>
    </div>
  );
}
