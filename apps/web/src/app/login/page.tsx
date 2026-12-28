'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AuthShell } from '@/components/layout/auth-shell';
import { SetupBanner } from '@/components/ui/setup-banner';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { getSupabaseClient } from '@/lib/supabase/client';

export default function LoginPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { user, organizations, configured, loading: authLoading, refreshWorkspaces } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && user) {
      router.replace(organizations.length > 0 ? '/dashboard' : '/onboarding');
    }
  }, [authLoading, organizations.length, router, user]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!configured) {
      setError(t.auth.errors.notConfigured);
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError(t.auth.errors.invalidEmail);
      return;
    }
    if (password.length < 6) {
      setError(t.auth.errors.invalidPassword);
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (signInError) {
        setError(signInError.message || t.auth.errors.generic);
        return;
      }

      const orgs = await refreshWorkspaces();
      router.replace(orgs.length > 0 ? '/dashboard' : '/onboarding');
    } catch {
      setError(t.auth.errors.generic);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <div className="space-y-6">
        {!configured && <SetupBanner />}

        <div className="pm-card p-6 sm:p-8">
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight text-ink">{t.auth.loginTitle}</h1>
            <p className="text-sm text-ink-muted">{t.auth.loginSubtitle}</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="email" className="block text-xs font-medium text-ink-muted">
                {t.auth.email}
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.auth.emailPlaceholder}
                className="pm-input"
                dir="ltr"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="password" className="block text-xs font-medium text-ink-muted">
                {t.auth.password}
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t.auth.passwordPlaceholder}
                className="pm-input"
                dir="ltr"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink"
              >
                {error}
              </div>
            )}

            <button type="submit" disabled={submitting} className="pm-btn-primary w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{submitting ? t.auth.signingIn : t.auth.signInButton}</span>
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-ink-muted">
            {t.auth.noAccount}{' '}
            <Link href="/signup" className="font-medium text-ink underline underline-offset-4">
              {t.auth.goToSignUp}
            </Link>
          </p>
        </div>
      </div>
    </AuthShell>
  );
}
