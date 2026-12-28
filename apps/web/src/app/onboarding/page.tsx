'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LogOut } from 'lucide-react';
import { AuthShell } from '@/components/layout/auth-shell';
import { SetupBanner } from '@/components/ui/setup-banner';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { slugifyWorkspace } from '@/lib/utils';
import type { Organization } from '@/lib/types';

function formatSupabaseError(err: { message?: string; details?: string | null; hint?: string | null; code?: string }): string {
  const parts = [err.message, err.details, err.hint, err.code ? `[${err.code}]` : ''].filter(Boolean);
  return parts.join(' — ') || 'Unexpected Supabase error.';
}

export default function OnboardingPage() {
  const router = useRouter();
  const { t } = useI18n();
  const {
    user,
    configured,
    loading: authLoading,
    registerOrganization,
    refreshWorkspaces,
    signOut,
  } = useAuth();

  const [workspaceName, setWorkspaceName] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [workspaceSlug, setWorkspaceSlug] = useState('');
  const [firstProject, setFirstProject] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && configured && !user) {
      router.replace('/login');
    }
  }, [authLoading, configured, router, user]);

  function handleNameChange(value: string) {
    setWorkspaceName(value);
    if (!slugTouched) {
      setWorkspaceSlug(slugifyWorkspace(value));
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!configured) {
      setError(t.auth.errors.notConfigured);
      return;
    }

    const cleanName = workspaceName.trim();
    if (cleanName.length < 2) {
      setError('Workspace name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const {
        data: { session: liveSession },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !liveSession?.user) {
        setError(sessionError ? formatSupabaseError(sessionError) : 'Your session expired. Please sign in again.');
        return;
      }

      const activeUserId = liveSession.user.id;

      // 1. Atomic workspace + owner membership creation via RPC
      const { data: rpcData, error: rpcError } = await supabase.rpc(
        'create_organization_with_owner',
        {
          p_name: cleanName,
          p_slug: workspaceSlug.trim() || null,
        }
      );

      if (rpcError || !rpcData) {
        console.error('[pmfetoai] create_organization_with_owner failed:', rpcError);
        const message = rpcError
          ? formatSupabaseError(rpcError)
          : t.onboarding.error;
        setError(message);
        return;
      }

      const createdOrg = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as Organization | undefined;
      if (!createdOrg?.id) {
        setError('Workspace was returned in an unexpected format. Please check Supabase SQL migrations.');
        return;
      }

      // 2. Immediately commit the new org into AuthContext so DashboardShell
      //    never bounces back to /onboarding due to stale React state.
      registerOrganization(createdOrg);

      // 3. Optionally create the starter project (surface real errors instead of swallowing)
      const projectName = firstProject.trim();
      if (projectName.length > 0) {
        const { error: projectError } = await supabase.from('projects').insert({
          org_id: createdOrg.id,
          name: projectName,
          description: '',
          created_by: activeUserId,
        });
        if (projectError) {
          console.error('[pmfetoai] starter project insert failed:', projectError);
          setError(`Workspace created, but starter project failed: ${formatSupabaseError(projectError)}`);
          return;
        }
      }

      // 4. Sync workspace list from DB (registerOrganization already guaranteed non-empty state)
      await refreshWorkspaces();
      registerOrganization(createdOrg);
      router.replace('/dashboard');
    } catch (err) {
      console.error('[pmfetoai] onboarding error:', err);
      setError(err instanceof Error ? err.message : t.onboarding.error);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace('/login');
  }

  return (
    <AuthShell>
      <div className="space-y-6">
        {!configured && <SetupBanner />}

        <div className="pm-card p-6 sm:p-8">
          <span className="pm-badge">{t.onboarding.stepBadge}</span>
          <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink">
            {t.onboarding.title}
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">{t.onboarding.subtitle}</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="workspaceName" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.workspaceName}
              </label>
              <input
                id="workspaceName"
                type="text"
                required
                minLength={2}
                value={workspaceName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={t.onboarding.workspaceNamePlaceholder}
                className="pm-input"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="workspaceSlug" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.workspaceSlug}
              </label>
              <input
                id="workspaceSlug"
                type="text"
                value={workspaceSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setWorkspaceSlug(e.target.value.toLowerCase());
                }}
                placeholder="acme-product"
                className="pm-input font-mono text-xs"
                dir="ltr"
              />
              <p className="text-[11px] text-ink-subtle">{t.onboarding.workspaceSlugHint}</p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="firstProject" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.firstProject}{' '}
                <span className="text-ink-subtle">({t.common.optional})</span>
              </label>
              <input
                id="firstProject"
                type="text"
                value={firstProject}
                onChange={(e) => setFirstProject(e.target.value)}
                placeholder={t.onboarding.firstProjectPlaceholder}
                className="pm-input"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink break-words"
              >
                {error}
              </div>
            )}

            <button type="submit" disabled={submitting} className="pm-btn-primary w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{submitting ? t.onboarding.creating : t.onboarding.submit}</span>
            </button>
          </form>

          {user && (
            <div className="mt-6 flex items-center justify-between border-t border-line pt-4 text-xs text-ink-subtle">
              <span className="truncate">{user.email}</span>
              <button type="button" onClick={handleSignOut} className="pm-btn-ghost h-7 px-2 text-xs">
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.common.signOut}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
