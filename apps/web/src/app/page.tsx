'use client';

import Link from 'next/link';
import { ArrowRight, ArrowLeft, Layers, Radio, Languages, Monitor } from 'lucide-react';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { BrandMark } from '@/components/ui/brand-mark';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { LanguageSwitcher } from '@/components/ui/language-switcher';
import { SetupBanner } from '@/components/ui/setup-banner';

export default function HomePage() {
  const { t, dir } = useI18n();
  const { user, configured, organizations, loading } = useAuth();
  const ArrowIcon = dir === 'rtl' ? ArrowLeft : ArrowRight;

  const destination = organizations.length > 0 ? '/dashboard' : '/onboarding';

  const features = [
    {
      icon: Layers,
      title: t.landing.features.multiTenantTitle,
      body: t.landing.features.multiTenantBody,
    },
    {
      icon: Radio,
      title: t.landing.features.realtimeTitle,
      body: t.landing.features.realtimeBody,
    },
    {
      icon: Languages,
      title: t.landing.features.bilingualTitle,
      body: t.landing.features.bilingualBody,
    },
    {
      icon: Monitor,
      title: t.landing.features.desktopTitle,
      body: t.landing.features.desktopBody,
    },
  ];

  const stack = ['Next.js', 'Tauri v2', 'FastAPI', 'Supabase Auth', 'Postgres RLS', 'Realtime'];

  return (
    <div className="min-h-screen bg-surface text-ink">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <Link href="/" className="hover:opacity-80 transition-opacity">
            <BrandMark />
          </Link>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeToggle />
            {!loading && user ? (
              <Link href={destination} className="pm-btn-primary ms-2 h-8 px-3 text-xs">
                {t.landing.goToDashboard}
              </Link>
            ) : (
              <Link href="/login" className="pm-btn-secondary ms-2 h-8 px-3 text-xs">
                {t.landing.signIn}
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16 md:py-24">
        {!configured && (
          <div className="mb-10">
            <SetupBanner />
          </div>
        )}

        <section className="max-w-2xl space-y-6">
          <span className="pm-badge">{t.landing.badge}</span>
          <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-5xl sm:leading-[1.12]">
            {t.landing.heroTitle}
          </h1>
          <p className="text-base leading-relaxed text-ink-muted sm:text-lg">
            {t.landing.heroSubtitle}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            {user ? (
              <Link href={destination} className="pm-btn-primary">
                <span>{t.landing.goToDashboard}</span>
                <ArrowIcon className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link href="/signup" className="pm-btn-primary">
                  <span>{t.landing.getStarted}</span>
                  <ArrowIcon className="h-4 w-4" />
                </Link>
                <Link href="/login" className="pm-btn-secondary">
                  {t.landing.signIn}
                </Link>
              </>
            )}
          </div>
        </section>

        <section className="mt-16 grid gap-4 sm:grid-cols-2">
          {features.map((feature) => {
            const Icon = feature.icon;
            return (
              <div key={feature.title} className="pm-card p-5 transition-colors hover:border-line-strong">
                <div className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink">
                  <Icon className="h-4 w-4" />
                </div>
                <h2 className="text-sm font-semibold text-ink">{feature.title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">{feature.body}</p>
              </div>
            );
          })}
        </section>

        <footer className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 text-xs text-ink-subtle">
          <div className="flex flex-wrap items-center gap-2">
            <span>{t.landing.stackLabel}:</span>
            {stack.map((item) => (
              <span
                key={item}
                className="rounded-md border border-line bg-surface-subtle px-2 py-0.5 text-ink-muted"
              >
                {item}
              </span>
            ))}
          </div>
          <span>© {new Date().getFullYear()} pmfetoai</span>
        </footer>
      </main>
    </div>
  );
}
