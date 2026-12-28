'use client';

import type { ReactNode } from 'react';
import { I18nProvider } from '@/components/providers/i18n-provider';
import { ThemeProvider } from '@/components/providers/theme-provider';
import { AuthProvider } from '@/components/providers/auth-provider';
import { BriefingProvider } from '@/components/providers/briefing-provider';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <I18nProvider>
        <AuthProvider>
          <BriefingProvider>{children}</BriefingProvider>
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
