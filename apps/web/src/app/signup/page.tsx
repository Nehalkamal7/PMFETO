'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { AuthShell } from '@/components/layout/auth-shell';
import { SetupBanner } from '@/components/ui/setup-banner';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { getSupabaseClient } from '@/lib/supabase/client';

export default function SignUpPage() {
  const router = useRouter();
  const { t, lang } = useI18n();
  const { user, organizations, configured, loading: authLoading } = useAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [awaitingEmailConfirmation, setAwaitingEmailConfirmation] = useState(false);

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

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length < 2) {
      setError(t.auth.errors.invalidName);
      return;
    }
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
      const redirectUrl =
        typeof window !== 'undefined' ? `${window.location.origin}/auth/callback/` : undefined;

      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          emailRedirectTo: redirectUrl,
          data: {
            full_name: trimmedName,
            preferred_lang: lang,
          },
        },
      });

      if (signUpError) {
        setError(signUpError.message || t.auth.errors.generic);
        return;
      }

      if (data.session) {
        router.replace('/onboarding');
      } else {
        setAwaitingEmailConfirmation(true);
      }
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
          {awaitingEmailConfirmation ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-subtle text-ink">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-ink">
                {t.auth.confirmEmailTitle}
              </h1>
              <p className="text-sm leading-relaxed text-ink-muted">{t.auth.confirmEmailBody}</p>
              <div className="pt-2">
                <Link href="/login" className="pm-btn-secondary w-full">
                  {t.auth.goToSignIn}
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <h1 className="text-xl font-semibold tracking-tight text-ink">
                  {t.auth.signupTitle}
                </h1>
                <p className="text-sm text-ink-muted">{t.auth.signupSubtitle}</p>
              </div>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                <div className="space-y-1.5">
                  <label htmlFor="fullName" className="block text-xs font-medium text-ink-muted">
                    {t.auth.fullName}
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t.auth.fullNamePlaceholder}
                    className="pm-input"
                  />
                </div>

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
                    autoComplete="new-password"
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
                  <span>{submitting ? t.auth.signingUp : t.auth.signUpButton}</span>
                </button>
              </form>

              <p className="mt-6 text-center text-xs text-ink-muted">
                {t.auth.hasAccount}{' '}
                <Link href="/login" className="font-medium text-ink underline underline-offset-4">
                  {t.auth.goToSignIn}
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
