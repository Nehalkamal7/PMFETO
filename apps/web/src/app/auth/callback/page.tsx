'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell } from '@/components/layout/auth-shell';
import { useI18n } from '@/components/providers/i18n-provider';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase/client';

export default function AuthCallbackPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function completeAuth() {
      if (!isSupabaseConfigured) {
        if (active) setError(t.auth.errors.notConfigured);
        return;
      }

      try {
        const supabase = getSupabaseClient();
        const params = new URLSearchParams(window.location.search);
        const code = params.get('code');

        if (code) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeError) {
            if (active) setError(exchangeError.message || t.auth.callbackError);
            return;
          }
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session) {
          if (active) setError(t.auth.callbackError);
          return;
        }

        const { data: orgs } = await supabase.from('organizations').select('id').limit(1);
        router.replace(orgs && orgs.length > 0 ? '/dashboard' : '/onboarding');
      } catch {
        if (active) setError(t.auth.callbackError);
      }
    }

    completeAuth();
    return () => {
      active = false;
    };
  }, [router, t.auth.callbackError, t.auth.errors.notConfigured]);

  return (
    <AuthShell>
      <div className="pm-card p-8 text-center space-y-4">
        {error ? (
          <>
            <p className="text-sm text-ink">{error}</p>
            <Link href="/login" className="pm-btn-secondary w-full">
              {t.auth.goToSignIn}
            </Link>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto h-5 w-5 animate-spin text-ink-muted" />
            <p className="text-sm text-ink-muted">{t.auth.callbackTitle}</p>
          </>
        )}
      </div>
    </AuthShell>
  );
}
