'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  CheckSquare,
  FolderKanban,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useBriefing } from '@/components/providers/briefing-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { BrandMark } from '@/components/ui/brand-mark';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { LanguageSwitcher } from '@/components/ui/language-switcher';
import { DesktopUpdateBanner } from '@/components/ui/desktop-update-banner';
import { CommandPalette } from '@/components/ui/command-palette';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

type RealtimeState = 'connecting' | 'live' | 'offline';

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
  const {
    user,
    profile,
    organizations,
    activeOrg,
    loading,
    workspacesLoaded,
    workspaceError,
    configured,
    setActiveOrgId,
    refreshWorkspaces,
    signOut,
  } = useAuth();
  const { briefingEnabled, overdueThreadCount } = useBriefing();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [realtimeState, setRealtimeState] = useState<RealtimeState>('offline');

  // Guard protected dashboard routes (wait for workspacesLoaded and never bounce on fetch error)
  useEffect(() => {
    if (loading || !workspacesLoaded) return;
    if (!configured) {
      router.replace('/login');
      return;
    }
    if (!user) {
      router.replace('/login');
      return;
    }
    if (organizations.length === 0 && !workspaceError) {
      router.replace('/onboarding');
    }
  }, [configured, loading, organizations.length, router, user, workspaceError, workspacesLoaded]);

  // Monitor Supabase Realtime channel health for the active workspace
  useEffect(() => {
    if (!configured || !user || !activeOrg) {
      setRealtimeState('offline');
      return;
    }

    const supabase = getSupabaseClient();
    setRealtimeState('connecting');

    const channel = supabase
      .channel(`workspace-health-${activeOrg.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `org_id=eq.${activeOrg.id}` },
        () => {
          // Individual pages subscribe with their own state handlers; this tracks live health
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeState('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeState('offline');
        } else {
          setRealtimeState('connecting');
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeOrg, configured, user]);

  async function handleSignOut() {
    await signOut();
    router.replace('/login');
  }

  if (workspaceError && organizations.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-6 text-ink">
        <div className="pm-card w-full max-w-md space-y-4 p-6 text-center">
          <p className="text-sm font-semibold">Failed to load workspaces</p>
          <p className="text-xs text-ink-muted break-words">{workspaceError}</p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => refreshWorkspaces()}
              className="pm-btn-primary h-8 px-4 text-xs"
            >
              {t.common.retry}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="pm-btn-secondary h-8 px-4 text-xs"
            >
              {t.common.signOut}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !workspacesLoaded || !user || !activeOrg) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface text-ink-muted">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t.common.loading}</span>
        </div>
      </div>
    );
  }

  const navItems = [
    { href: '/dashboard', label: t.nav.overview, icon: LayoutDashboard, exact: true },
    // Strictly opt-in: hide /today completely when Daily Briefing is disabled
    ...(briefingEnabled
      ? [
          {
            href: '/today',
            label: t.nav.today,
            icon: Sparkles,
            exact: false,
            badge: overdueThreadCount > 0 ? overdueThreadCount : undefined,
          },
        ]
      : []),
    { href: '/dashboard/projects', label: t.nav.projects, icon: FolderKanban, exact: false, altPrefix: '/projects' },
    { href: '/dashboard/tasks', label: t.nav.tasks, icon: CheckSquare, exact: false },
    { href: '/integrations', label: t.nav.integrations, icon: Plug, exact: false, altPrefix: '/dashboard/connectors' },
    ...(profile?.role === 'super_admin'
      ? [{ href: '/admin', label: t.nav.admin, icon: ShieldCheck, exact: false }]
      : []),
    { href: '/settings', label: t.nav.settings, icon: Settings, exact: false, altPrefix: '/dashboard/settings' },
  ];

  const normalizedPath = pathname.replace(/\/+$/, '') || '/';

  const realtimeLabel =
    realtimeState === 'live'
      ? t.nav.realtimeLive
      : realtimeState === 'connecting'
      ? t.nav.realtimeConnecting
      : t.nav.realtimeOffline;

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-line px-4">
        <Link href="/dashboard" onClick={() => setMobileNavOpen(false)}>
          <BrandMark />
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="pm-btn-ghost h-8 w-8 p-0 lg:hidden"
          aria-label={t.common.close}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Workspace Switcher */}
      <div className="border-b border-line p-3">
        <label
          htmlFor="workspace-select"
          className="mb-1.5 block px-1 text-[11px] font-medium uppercase tracking-wider text-ink-subtle"
        >
          {t.nav.workspaces}
        </label>
        <div className="flex items-center gap-1.5">
          <select
            id="workspace-select"
            value={activeOrg.id}
            onChange={(e) => setActiveOrgId(e.target.value)}
            className="pm-input h-8 py-1 text-xs font-medium"
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
          <Link
            href="/onboarding"
            title={t.nav.newWorkspace}
            aria-label={t.nav.newWorkspace}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            <Plus className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = item.exact
            ? normalizedPath === item.href
            : normalizedPath.startsWith(item.href) ||
              (item.altPrefix ? normalizedPath.startsWith(item.altPrefix) : false);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-accent text-accent-fg'
                  : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate flex-1">{item.label}</span>
              {'badge' in item && item.badge ? (
                <span className="rounded-full border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink">
                  {item.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {/* Footer user summary */}
      <div className="border-t border-line p-3 space-y-2">
        <div className="flex items-center justify-between px-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-ink">
              {profile?.full_name || user.email}
            </p>
            <p className="truncate text-[11px] text-ink-subtle">{user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="pm-btn-ghost w-full justify-start text-xs"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{t.common.signOut}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-surface-subtle text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-e border-line bg-surface lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-64 border-e border-line bg-surface">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="pm-btn-ghost h-8 w-8 p-0 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="truncate text-sm font-semibold text-ink">{activeOrg.name}</span>
            <span className="pm-badge hidden sm:inline-flex">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  realtimeState === 'live'
                    ? 'bg-ink'
                    : realtimeState === 'connecting'
                    ? 'bg-ink-subtle animate-pulse'
                    : 'bg-line-strong'
                )}
              />
              {realtimeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('pmfetoai:open-command-palette'))}
              className="hidden sm:inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-surface-subtle px-2.5 text-xs text-ink-subtle transition-colors hover:border-line-strong hover:text-ink"
              title="Quick search (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search…</span>
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                Ctrl K
              </kbd>
            </button>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>

        <DesktopUpdateBanner />
        <CommandPalette />

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
